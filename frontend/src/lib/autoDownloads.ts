// Automatic downloads (ticket "Apps: Automatische Downloads"): only in the app. Per device a space
// (GB) that the app fills by itself with tracks the server suggests for it
// (POST /discover/auto-downloads: about 70 % familiar, 30 % to discover, never a track the app has
// already). The suggestion is one set of the app's downloads (kind `autodl`), kept apart from the
// own downloads; a track that an own set holds as well stays when the automatic set lets it go.
// Once a week the tracks that were played are replaced first; the app does this while it runs.

import { currentConnection, post, type Track } from "./api";
import { downloads } from "./downloadState.svelte";
import { dl, refreshDownloads } from "./downloads.svelte";
import { t } from "./i18n.svelte";
import { activeSource } from "./source.svelte";

export interface AutoSettings {
  enabled: boolean;
  /** The space in GB (1 GB = 1,000,000,000 bytes, as the server counts). */
  gb: number;
  /** When the set was filled and exchanged last (ms); null: never. */
  lastRun: number | null;
}

export const AUTO_GB = [1, 2, 5, 10] as const;
const KEY = "audium.autoDownloads";
const DEFAULTS: AutoSettings = { enabled: false, gb: 2, lastRun: null };
const WEEK_MS = 7 * 24 * 3600 * 1000;
export const AUTO_SET = "autodl:tracks";

export function autoSettings(): AutoSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveAutoSettings(changes: Partial<AutoSettings>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...autoSettings(), ...changes }));
  } catch {
    /* private mode */
  }
}

/** A track of the automatic set as the app's database knows it (downloads.rs `auto_state`). */
export interface AutoRow {
  id: number;
  state: string;
  /** Bytes on the device (0 until it is loaded). */
  bytes: number;
  /** The track as the server listed it in the suggestion, with its `size`. */
  track: Track & { size?: number };
  heard: boolean;
  /** Another set (an own download) holds it as well. */
  owned: boolean;
}

interface Suggestion {
  tracks: (Track & { size: number })[];
}

/** The space a track takes: its file once loaded, else the size the server listed. */
const used = (r: AutoRow) => (r.state === "done" ? r.bytes : (r.track.size ?? 0));

/** What stays of the automatic set. Tracks an own download holds are the user's now and leave the
 * set; failed ones are replaced; on an exchange so is everything heard. If the set is over its
 * space (a smaller one was chosen), the last tracks go. `free` is what is left to fill. */
export function planAuto(rows: AutoRow[], limitBytes: number, exchange: boolean): { keep: AutoRow[]; dropped: number[]; free: number } {
  const dropped = rows.filter((r) => !r.owned && (r.state === "failed" || (exchange && r.heard))).map((r) => r.id);
  const keep = rows.filter((r) => !r.owned && !dropped.includes(r.id));
  let total = keep.reduce((sum, r) => sum + used(r), 0);
  while (total > limitBytes && keep.length) {
    const last = keep.pop()!;
    dropped.push(last.id);
    total -= used(last);
  }
  return { keep, dropped, free: limitBytes - total };
}

/** Whether the weekly exchange is due. */
export function exchangeDue(lastRun: number | null, now: number): boolean {
  return lastRun === null || now - lastRun >= WEEK_MS;
}

let running = false;

/** Fills and exchanges the automatic downloads: switched off, the set goes; on, it is made up once
 * a week (or at once with `force`, after the space was changed) from the server's suggestion.
 * Nothing changes if the server cannot be asked. Returns what it did, for the tests. */
export async function syncAutoDownloads(force = false, now = Date.now()): Promise<"off" | "skipped" | "busy" | "done" | "failed"> {
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return "skipped";
  const server = currentConnection()?.server;
  // Only with the server there: offline the downloads answer, and they cannot suggest anything.
  if (!server || activeSource().kind !== "server") return "skipped";
  const settings = autoSettings();
  if (!settings.enabled) {
    if (downloads.sets[AUTO_SET]) {
      await dl("remove", { server, kind: "autodl", reference: "tracks" });
      await refreshDownloads();
    }
    return "off";
  }
  const due = exchangeDue(settings.lastRun, now);
  if (!due && !force) return "skipped";
  if (running) return "busy";
  running = true;
  try {
    const state = await dl<{ tracks: AutoRow[]; known: number[] }>("auto_state", { server });
    const { keep, dropped, free } = planAuto(state.tracks, settings.gb * 1e9, due);
    let added: Suggestion["tracks"] = [];
    if (free >= 1e6) {
      // Everything the app has, and what just went: the server fills the space with others.
      const exclude = [...new Set([...state.known, ...dropped])].slice(0, 50_000);
      added = (await post<Suggestion>("/discover/auto-downloads", { limit_mb: Math.floor(free / 1e6), exclude })).tracks;
    }
    const tracks = [...keep.map((r) => r.track), ...added];
    if (tracks.length) {
      const { downloadSet } = await import("./downloadActions");
      await downloadSet("autodl", "tracks", t("Automatische Downloads"), tracks);
    } else if (state.tracks.length) {
      await dl("remove", { server, kind: "autodl", reference: "tracks" });
      await refreshDownloads();
    }
    if (due) saveAutoSettings({ lastRun: now });
    return "done";
  } catch {
    return "failed";
  } finally {
    running = false;
  }
}

/** A change in Settings > Downloads: switching on fills at once, switching off empties, a new space
 * is made up at once (a smaller one trims the set, a bigger one is filled). */
export async function applyAutoSettings(changes: Partial<Pick<AutoSettings, "enabled" | "gb">>) {
  saveAutoSettings(changes.enabled ? { ...changes, lastRun: null } : changes);
  await syncAutoDownloads(true);
}

/** The button "Empty": the automatic downloads go. They are filled again with the next weekly
 * exchange (or when the feature is switched on again). */
export async function clearAutoDownloads(now = Date.now()) {
  const server = currentConnection()?.server;
  if (!server) return;
  await dl("remove", { server, kind: "autodl", reference: "tracks" });
  saveAutoSettings({ lastRun: now });
  await refreshDownloads();
}

/** A track was played: if the automatic downloads hold it, the next exchange replaces it first. */
export async function markHeard(trackId: number) {
  const server = currentConnection()?.server;
  if (!server || !downloads.sets[AUTO_SET]) return;
  await dl("heard", { server, trackId }).catch(() => {});
}
