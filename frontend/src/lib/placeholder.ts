// Placeholders for tracks that lie on this device only, in playlists of the server (ticket
// "gemeinsame Bibliothek"). The server keeps a place and an opaque reference, nothing else: no
// title, artist, album or file name. Only this device can tell what a reference means.
//
// The reference is a random key of this installation plus the id of the track in the device's own
// library: it says nothing about the track, and another device's references do not resolve here
// (its key differs), so its placeholders stay hidden.

import { rawId } from "./trackRef";

const KEY = "audium.deviceKey";
const NOTICED = "audium.localNotice";

/** 12 hex characters, random, made once per installation. */
export function deviceKey(): string {
  try {
    const have = localStorage.getItem(KEY);
    if (have && /^[0-9a-f]{12}$/.test(have)) return have;
  } catch {
    /* private mode: a key for this run only */
  }
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const made = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(KEY, made);
  } catch {
    /* private mode */
  }
  return made;
}

/** The reference of a track of the device (its id in the mixed library or the device's own). */
export function refOf(trackId: number): string {
  return `${deviceKey()}.${rawId(trackId).toString(36)}`;
}

/** The device's own track id behind a reference of this device; null for anything else (another
 * device's reference, or garbage). */
export function resolveRef(ref: string): number | null {
  const dot = ref.indexOf(".");
  if (dot !== 12 || ref.slice(0, dot) !== deviceKey()) return null;
  const rest = ref.slice(dot + 1);
  if (!/^[0-9a-z]{1,12}$/.test(rest)) return null;
  const id = parseInt(rest, 36);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// --- the notice, once per playlist -------------------------------------------------------------

function noticed(): Record<string, true> {
  try {
    return JSON.parse(localStorage.getItem(NOTICED) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** Whether the notice that local tracks stay on this device is due for this playlist: the first
 * time one is added to it. `playlist`: its id, or "new" for one just made (given its id later). */
export function noticeDue(playlist: number | string): boolean {
  return !noticed()[String(playlist)];
}

export function noticeShown(playlist: number | string) {
  const all = noticed();
  all[String(playlist)] = true;
  try {
    localStorage.setItem(NOTICED, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}
