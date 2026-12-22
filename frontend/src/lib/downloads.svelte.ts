// Downloads from the audium server, to play offline (ticket "Apps: Titel, Alben und Playlists
// herunterladen"): only in the app. The files, their queue and the sets they belong to live in the
// app's local database (app/src-tauri/src/local/downloads.rs); this module hands it what to load
// (the tracks as the server lists them, the stream of the chosen quality) and follows its progress.
// The settings belong to this device, like the player's.

import { currentConnection } from "./api";
import { browserCanPlay, chooseSource, transcodeTarget, type CanPlay } from "./playback";
import type { Track } from "./api";
import { downloads } from "./downloadState.svelte";
import { mine } from "./mine.svelte";
import { activeSource, serverSource, useSource } from "./source.svelte";

export type DownloadQuality = "original" | "high" | "normal" | "low";

export interface DownloadSettings {
  quality: DownloadQuality;
  /** Load only over Wi-Fi (Android; a computer is not on a mobile network). */
  wifiOnly: boolean;
  /** Favorite songs are downloaded by themselves (and go when they stop being favorites). */
  favorites: boolean;
}

const SETTINGS_KEY = "audium.downloads";
const DEFAULTS: DownloadSettings = { quality: "original", wifiOnly: true, favorites: true };

/** kbit/s of the converted qualities (Opus where the app plays it, else AAC or MP3). */
const KBPS: Record<Exclude<DownloadQuality, "original">, number> = { high: 256, normal: 128, low: 64 };

export function downloadSettings(): DownloadSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveDownloadSettings(changes: Partial<DownloadSettings>) {
  const next = { ...downloadSettings(), ...changes };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  applyNetwork();
}

/** The stream to load for a quality: the original file, or a conversion the app can play. With
 * a track, "original" is its file only if the app plays that format (AIFF, WMA, APE … are converted
 * in high quality, as the player streams them): a download must play without the server. */
export function streamFor(quality: DownloadQuality, canPlay: CanPlay = browserCanPlay(), track?: Pick<Track, "codec" | "bitrate">): string {
  if (quality === "original") {
    if (!track) return "format=raw";
    // PCM is WAV or AIFF, the track does not say which, and a web view plays only WAV. Online the
    // player falls back to a conversion; offline it cannot, so PCM comes converted.
    const choice = chooseSource(track.codec === "pcm" ? { ...track, codec: "aiff-or-wav" } : track, "auto", canPlay);
    return choice.format === "raw" ? "format=raw" : `format=${choice.format}&bitrate=${choice.kbps}`;
  }
  return `format=${transcodeTarget(canPlay)}&bitrate=${KBPS[quality]}`;
}

export { downloads } from "./downloadState.svelte";

type Internals = { invoke(cmd: string, args?: unknown): Promise<unknown>; transformCallback(cb: (e: { payload: unknown }) => void): number };
const tauri = () => (window as unknown as { __TAURI_INTERNALS__: Internals }).__TAURI_INTERNALS__;

export function dl<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return tauri().invoke(`download_${command}`, args) as Promise<T>;
}

/** Reads the state again from the app's database. */
export async function refreshDownloads() {
  const server = currentConnection()?.server;
  if (!server) return;
  const s = await dl<{
    tracks: Record<string, string>;
    bytes: number;
    auto_bytes?: number;
    sets: { kind: string; ref: string; tracks: number; done: number; failed: number }[];
  }>("state", { server });
  downloads.tracks = s.tracks;
  downloads.bytes = s.bytes;
  downloads.autoBytes = s.auto_bytes ?? 0;
  downloads.sets = Object.fromEntries(s.sets.map((x) => [`${x.kind}:${x.ref}`, { tracks: x.tracks, done: x.done, failed: x.failed }]));
  // The tracks done play from their files from now on, also at home (offlineMode.svelte.ts).
  await import("./offlineMode.svelte").then((m) => m.refreshCatalog()).catch(() => {});
}

interface NetworkInformation extends EventTarget {
  type?: string;
}
const network = () => (typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: NetworkInformation }).connection : undefined);

/** "Only over Wi-Fi": the worker waits while the phone is on a mobile network. */
function applyNetwork() {
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return;
  const type = network()?.type;
  void dl("pause", { paused: downloadSettings().wifiOnly && type === "cellular" }).catch(() => {});
}

let started = false;
/** How often a running app looks whether the weekly exchange of the automatic downloads is due. */
const AUTO_CHECK_MS = 3600_000;

/** The favorite songs' downloads follow the hearts, a moment after the last change (several
 * hearts in a row are one sync). Not before the server said which they are: offline at the
 * start the set is empty, and that is not "no favorites". Returns the cancel of the wait. */
export function scheduleFavoritesSync(ids: Set<number>, loaded: boolean): (() => void) | undefined {
  // Offline the favorites are the downloaded ones: nothing to sync until the server is back.
  if (!loaded || activeSource().kind === "offline") return;
  const timer = setTimeout(() => {
    if (authorized) void import("./downloadActions").then((a) => a.syncFavorites(ids)).catch(() => {});
  }, 2000);
  return () => clearTimeout(timer);
}
/** The server the worker may load from now (its token handed over). */
let authorized: string | null = null;

/** Logged out, or on the device's own music: the worker gets no token any more. */
export async function stopDownloads() {
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return;
  // Logged out while offline: the next login asks the server, not the downloads.
  if (activeSource().kind === "offline") useSource(serverSource);
  if (!authorized) return;
  const server = authorized;
  authorized = null;
  await dl("auth", { server, token: null }).catch(() => {});
}

/** In the app with a server: lets the worker load with the app's token, follows its progress
 * and the network. Again after a login (another token); `null` after a logout. */
export async function startDownloads() {
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return;
  const conn = currentConnection();
  if (!conn?.server) return;
  // Another server than before: the old one's token goes (its downloads stay until deleted).
  if (authorized && authorized !== conn.server) await stopDownloads();
  await dl("auth", { server: conn.server, token: conn.token }).catch(() => {});
  authorized = conn.token ? conn.server : null;
  if (!started) {
    started = true;
    const t = tauri();
    const handler = t.transformCallback(({ payload }) => {
      const p = payload as { server: string; track_id: number; state: string };
      if (p.server !== currentConnection()?.server) return;
      if (p.state === "done") void refreshDownloads();
      else downloads.tracks[p.track_id] = p.state;
    });
    void t.invoke("plugin:event|listen", { event: "download", target: { kind: "Any" }, handler }).catch(() => (started = false));
    // The worker got 401 for its files: the app password was revoked.
    const revoked = t.transformCallback(({ payload }) => {
      if (payload === currentConnection()?.server) void forgetServer(payload as string);
    });
    void t.invoke("plugin:event|listen", { event: "download-unauthorized", target: { kind: "Any" }, handler: revoked }).catch(() => {});
    network()?.addEventListener("change", applyNetwork);
    // The automatic downloads are exchanged once a week; the app may run for longer than that.
    setInterval(() => void import("./autoDownloads").then((a) => a.syncAutoDownloads()).catch(() => {}), AUTO_CHECK_MS);
    // Favorite songs offline by themselves: after each change, a moment later (several hearts in
    // a row are one sync).
    $effect.root(() => {
      $effect(() => scheduleFavoritesSync(mine.favoriteTracks, mine.favoritesLoaded));
    });
  }
  applyNetwork();
  // Offline with downloads: the pages answer from them (offlineMode.svelte.ts).
  void import("./offlineMode.svelte").then((m) => m.watchOffline());
  await refreshDownloads().catch(() => {});
  if (activeSource().kind === "server") void catchUp();
}

/** With the server there: plays from offline are reported, downloaded playlists and mixes follow
 * the server (also when it is back after a gap, offlineMode.svelte.ts). */
export async function catchUp() {
  await import("./offlinePlays").then((p) => p.sendPlays()).catch(() => {});
  await import("./downloadActions").then((a) => a.syncSets()).catch(() => {});
  await import("./autoDownloads").then((a) => a.syncAutoDownloads()).catch(() => {});
}

/** A 401 that means "this app's password was revoked": the token went with it, and it was not
 * the login itself (a wrong password there must not delete anything). */
export function revoked(u: { path: string; withToken: boolean }): boolean {
  return u.withToken && !u.path.startsWith("/auth/app-login");
}

/** The app password was revoked on the server (the next contact said 401): the downloads of
 * that server go from the device, as the ticket decided. Offline the app stays logged in. */
export async function forgetServer(server: string) {
  authorized = null;
  await dl("forget", { server }).catch(() => {});
  await refreshDownloads().catch(() => {});
}
