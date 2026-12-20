// The device's own music as a source (source.svelte.ts): the app's local library
// (app/src-tauri/src/local) answers the pages' requests in the REST API's shapes; streams and
// covers come from the files through Tauri's asset protocol (only the chosen folders and the
// covers are allowed there). Nothing goes over the network.

import { ApiError, isApp, type Params } from "./api";
import { msg } from "./i18n.svelte";
import { nativePlayback } from "./native";
import type { Source } from "./source.svelte";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: { convertFileSrc(path: string, protocol?: string): string; invoke(cmd: string, args?: unknown): Promise<unknown> };
  }
}

const MODE_KEY = "audium.mode";

/** The app plays the device's music, without a server (chosen at the start, see Auth.svelte). */
export function usesDevice(): boolean {
  try {
    return isApp && localStorage.getItem(MODE_KEY) === "local";
  } catch {
    return false;
  }
}

export function setUsesDevice(on: boolean) {
  try {
    if (on) localStorage.setItem(MODE_KEY, "local");
    else localStorage.removeItem(MODE_KEY);
  } catch {
    /* private mode */
  }
}

const tauri = () => {
  const t = typeof window !== "undefined" ? window.__TAURI_INTERNALS__ : undefined;
  if (!t) throw new ApiError(0, "unavailable", "not the app");
  return t;
};

/** A command of the local library (app/src-tauri/src/local/mod.rs). */
export function local<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return tauri().invoke(`local_${command}`, args) as Promise<T>;
}

export interface LocalStatus {
  tracks: number;
  scanning: boolean;
  covers: string;
}

/** Where each track's file is, from the answers the pages got (a stream URL is asked by id). */
const paths = new Map<number, string>();
let coversDir = "";

function notePaths(value: unknown, depth = 0) {
  if (depth > 3 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const v of value) notePaths(v, depth + 1);
    return;
  }
  const o = value as Record<string, unknown>;
  if (typeof o.id === "number" && typeof o.path === "string" && "duration_ms" in o) paths.set(o.id, o.path);
  // Lists, an album's tracks, a playlist item's or a history entry's track.
  for (const key of ["items", "tracks", "track"]) if (key in o) notePaths(o[key], depth + 1);
}

/** The streams and covers, as asset URLs of the files. */
export function localMediaUrl(path: string): string {
  const stream = path.match(/^\/tracks\/(\d+)\/stream$/);
  if (stream) {
    const file = paths.get(Number(stream[1]));
    if (!file) return "";
    // Android plays in its own service (native.ts), which reads the file itself.
    if (nativePlayback) return "file://" + file.split("/").map(encodeURIComponent).join("/");
    return tauri().convertFileSrc(file, "asset");
  }
  const cover = path.match(/^\/covers\/([0-9a-f]+)\/(\d+)$/);
  if (cover && coversDir) {
    const size = Number(cover[2]) <= 64 ? 64 : Number(cover[2]) <= 256 ? 256 : 600;
    return tauri().convertFileSrc(`${coversDir}/${cover[1]}_${size}.jpg`, "asset");
  }
  return "";
}

/** As the library accepts (usercover.rs MAX_BYTES, the server's limit for a cover). */
const MAX_PICTURE_BYTES = 10_000_000;

/** What went wrong with a picture for a cover, as a text to translate (t()). */
function pictureError(code: string): string | null {
  if (code === "too_large") return msg("Das Bild ist zu groß. Wähle eines unter 10 MB.");
  if (code === "bad_image") return msg("Diese Datei lässt sich nicht als Bild lesen. Wähle ein JPG-, PNG- oder WebP-Bild.");
  return null;
}

/** A picture (the cover chosen in the system's file dialog) as the library takes it: in the
 * request's JSON, as base64. */
async function pictureBody(blob: Blob): Promise<{ image: string }> {
  if (blob.size > MAX_PICTURE_BYTES) throw new ApiError(413, "too_large", "the image is too big");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { image: btoa(binary) };
}

export const localSource: Source = {
  kind: "local",
  // A device on its own has its library, search, playlists, favorites and queue; nothing of a
  // server's (analysis, mixes, radio, other users, remote control, server settings).
  can: { analysis: false, discover: false, radio: false, users: false, remote: false, admin: false, transcode: false, playlists: true, edit: true },
  async handle(method, path, params, body) {
    try {
      if (body instanceof Blob) body = await pictureBody(body);
      const answer = await local<unknown>("request", { method, path, params: (params ?? {}) as Params, body: body ?? null });
      notePaths(answer);
      return answer;
    } catch (e) {
      const err = e as { status?: number; code?: string; message?: string };
      const code = err?.code ?? "error";
      throw new ApiError(err?.status ?? 500, code, pictureError(code) ?? err?.message ?? String(e));
    }
  },
  mediaUrl: (path) => localMediaUrl(path),
};

/** Android: may the app read the device's music? Asks once (the system's dialog). Elsewhere true.
 * Android 13 and later ask for the audio files (needed) and the images (cover files, only nice to
 * have); before 13 one storage permission covers both. */
export async function mayReadMusic(): Promise<boolean> {
  if (!nativePlayback) return true;
  const ask = (command: string, args?: unknown) =>
    (tauri().invoke(`plugin:audium|${command}`, args) as Promise<Record<string, string>>).catch(() => ({}) as Record<string, string>);
  const status = await ask("check_permissions");
  if (status.audio === "granted" || status.storage === "granted") return true;
  if ((await ask("request_permissions", { permissions: ["audio", "images"] })).audio === "granted") return true;
  // An older Android knows only the storage permission (the manifest limits it to those).
  return (await ask("request_permissions", { permissions: ["storage"] })).storage === "granted";
}

interface ScanEvent {
  done?: boolean;
  summary?: { added: number; updated: number; removed: number };
}

let listening = false;

/** Calls `changed` when a scan of the library (local_scan) ended and found something new, changed
 * or gone. Once per app start; Tauri's event plugin without its JS package (kept out of the web
 * build). */
export function onLibraryChanged(changed: () => void) {
  if (listening) return;
  listening = true;
  const t = tauri() as ReturnType<typeof tauri> & { transformCallback(cb: (e: { payload: ScanEvent }) => void): number };
  const handler = t.transformCallback(({ payload: p }) => {
    if (p.done && p.summary && p.summary.added + p.summary.updated + p.summary.removed > 0) changed();
  });
  void t.invoke("plugin:event|listen", { event: "local-scan", target: { kind: "Any" }, handler }).catch(() => (listening = false));
}

/** What went wrong with a music folder, as a text to translate (t()): kept as the key, so it
 * follows a change of the language. */
export function folderError(e: unknown): string {
  const text = String(e);
  if (text.startsWith("overlaps:")) return msg("Dieser Ordner liegt in einem anderen oder enthält einen, die du schon hast.");
  if (text === "scanning") return msg("Gerade läuft ein Scan. Versuch es danach noch einmal.");
  return msg("Dieser Ordner lässt sich nicht lesen.");
}

/** Ready to answer: knows where the covers are. */
export async function startLocal(): Promise<LocalStatus> {
  const status = await local<LocalStatus>("status");
  // The queue saved by the player (player.svelte.ts) plays on after a reload: its tracks carry
  // their paths.
  try {
    notePaths(JSON.parse(localStorage.getItem("audium.player") ?? "null"));
  } catch {
    /* nothing saved */
  }
  coversDir = status.covers.replaceAll("\\", "/");
  return status;
}

/** For tests: forget what was noted. */
export function resetLocal() {
  paths.clear();
  coversDir = "";
}
