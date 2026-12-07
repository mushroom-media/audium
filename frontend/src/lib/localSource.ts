// The device's own music as a source (source.svelte.ts): the app's local library
// (app/src-tauri/src/local) answers the pages' requests in the REST API's shapes; streams and
// covers come from the files through Tauri's asset protocol (only the chosen folders and the
// covers are allowed there). Nothing goes over the network.

import { ApiError, isApp, type Params } from "./api";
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
  for (const key of ["items", "tracks"]) if (key in o) notePaths(o[key], depth + 1);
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

export const localSource: Source = {
  kind: "local",
  // A device on its own has its library, search, playlists, favorites and queue; nothing of a
  // server's (analysis, mixes, radio, other users, remote control, server settings).
  // Own playlists and favorites come in the next step (playlists: false until then).
  can: { analysis: false, discover: false, radio: false, users: false, remote: false, admin: false, playlists: false },
  async handle(method, path, params) {
    try {
      const answer = await local<unknown>("request", { method, path, params: (params ?? {}) as Params });
      notePaths(answer);
      return answer;
    } catch (e) {
      const err = e as { status?: number; code?: string; message?: string };
      throw new ApiError(err?.status ?? 500, err?.code ?? "error", err?.message ?? String(e));
    }
  },
  mediaUrl: (path) => localMediaUrl(path),
};

/** Android: may the app read the device's music? Asks once (the system's dialog). Elsewhere true. */
export async function mayReadMusic(): Promise<boolean> {
  if (!nativePlayback) return true;
  const ask = (command: string, args?: unknown) =>
    (tauri().invoke(`plugin:audium|${command}`, args) as Promise<Record<string, string>>).catch(() => ({}) as Record<string, string>);
  const has = (r: Record<string, string>) => Object.values(r).includes("granted");
  if (has(await ask("check_permissions"))) return true;
  // "media" from Android 13 on, "storage" before: one of them exists on a device.
  return has(await ask("request_permissions", { permissions: ["media"] })) || has(await ask("request_permissions", { permissions: ["storage"] }));
}

/** Ready to answer: knows where the covers are. */
export async function startLocal(): Promise<LocalStatus> {
  const status = await local<LocalStatus>("status");
  coversDir = status.covers.replaceAll("\\", "/");
  return status;
}

/** For tests: forget what was noted. */
export function resetLocal() {
  paths.clear();
  coversDir = "";
}
