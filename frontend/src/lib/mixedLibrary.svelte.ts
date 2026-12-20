// The app's mixed library switched on and off (ticket "gemeinsame Bibliothek"): with a server and
// music on the device, library, albums, artists, titles and search show both, and the filter
// "this device only" narrows them to the device's own. The source itself is in mixedSource.ts.

import { httpRequest, type Params } from "./api";
import { link } from "./link.svelte";
import { localSource, onLibraryChanged, startLocal } from "./localSource";
import { activeSource, serverSource, setOnlineSource, useSource, type Source } from "./source.svelte";

const OFF_KEY = "audium.mixed";
const ONLY_KEY = "audium.deviceOnly";

function flag(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setFlag(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

export const scope = $state({
  /** The mixed library is the source now: the filter shows and the lists carry both. */
  mixed: false,
  /** The filter "this device only". */
  deviceOnly: flag(ONLY_KEY) === "1",
});

/** Whether the user wants both together (the default); a setting for the one who wants them apart. */
export function mixedWanted(): boolean {
  return flag(OFF_KEY) !== "off";
}

export function setMixedWanted(on: boolean) {
  setFlag(OFF_KEY, on ? null : "off");
}

let mixed: (Source & { invalidate(): void }) | null = null;
let listening = false;

/** The two libraries as one: the pages ask for the same paths, the mixed source answers. */
export async function enableMixed() {
  if (mixed) return;
  const { createMixedSource } = await import("./mixedSource");
  await startLocal(); // knows where the covers are
  const call = (method: string, path: string, params?: Params, body?: unknown, signal?: AbortSignal) =>
    localSource.handle!(method, path, params, body, signal) as Promise<never>;
  mixed = createMixedSource({
    server: (method, path, params, body, signal) => httpRequest(method, path, { params, body, signal }),
    device: call,
    deviceOnly: () => scope.deviceOnly,
    deviceMedia: (path) => localSource.mediaUrl?.(path),
    deviceCoverFile: (hash) => localSource.coverFile?.(hash),
  });
  setOnlineSource(mixed);
  // Offline the downloads answer instead (offlineMode.svelte.ts) and come back to this one.
  if (activeSource().kind === "server") useSource(mixed);
  scope.mixed = true;
  if (!listening) {
    listening = true;
    onLibraryChanged(() => {
      mixed?.invalidate();
      link.epoch++;
    });
  }
  link.epoch++;
}

/** Back to the server alone (logged out, the device's folders gone, or the user's choice). */
export function disableMixed() {
  if (!mixed) return;
  if (activeSource() === mixed) useSource(serverSource);
  setOnlineSource(serverSource);
  mixed = null;
  scope.mixed = false;
  link.epoch++;
}

/** The filter "this device only" on or off; the lists load again. */
export function setDeviceOnly(on: boolean) {
  if (scope.deviceOnly === on) return;
  scope.deviceOnly = on;
  setFlag(ONLY_KEY, on ? "1" : null);
  mixed?.invalidate();
  link.epoch++;
}

/** Forgets what the mixed library holds in memory (a scan found something, a playlist changed). */
export function refreshMixed() {
  mixed?.invalidate();
}
