// The app's mixed library switched on and off (ticket "gemeinsame Bibliothek"): with a server and
// music on the device, library, albums, artists, titles and search show both. The source itself is
// in mixedSource.ts, what the pages read in mixedScope.svelte.ts.

import { request, type Params } from "./api";
import { link } from "./link.svelte";
import { localSource, onLibraryChanged, startLocal } from "./localSource";
import { hooks, scope } from "./mixedScope.svelte";
import { activeSource, online, serverSource, useSource, type Source } from "./source.svelte";

export { mixedWanted, scope, setDeviceOnly, setMixedWanted } from "./mixedScope.svelte";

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
    server: (method, path, params, body, signal) => request(method, path, { params, body, signal, direct: true }),
    device: call,
    deviceOnly: () => scope.deviceOnly,
    deviceMedia: (path) => localSource.mediaUrl?.(path),
    deviceCoverFile: (hash) => localSource.coverFile?.(hash),
    onPlaceholders: (playlist, ids) => void import("./localNotice").then((m) => m.tellOnce(playlist, ids)),
  });
  online.source = mixed;
  // Offline the downloads answer instead (offlineMode.svelte.ts) and come back to this one.
  if (activeSource().kind === "server") useSource(mixed);
  scope.mixed = true;
  hooks.invalidate = () => mixed?.invalidate();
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
  const wasActive = activeSource() === mixed;
  online.source = serverSource;
  if (wasActive) useSource(serverSource);
  mixed = null;
  hooks.invalidate = null;
  scope.mixed = false;
  link.epoch++;
}

/** Forgets what the mixed library holds in memory (a scan found something, a playlist changed). */
export function refreshMixed() {
  mixed?.invalidate();
}
