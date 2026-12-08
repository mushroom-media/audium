// The app's two sources side by side (product decision of 2026-11-03, ticket assumption 1): the
// device's own music and an audium server, one at a time, switched at the top. Not a mixed
// library: each keeps its own playlists, favorites and history, and nothing of the device's goes
// to the server.

import { currentConnection, isApp } from "./api";
import { local, setUsesDevice, usesDevice } from "./localSource";
import { player } from "./player.svelte";

export type SourceKind = "local" | "server";

/** What this app has set up: music folders on the device, a server it is logged in to. */
export const sources = $state({ device: false, server: false });

/** Looks what is set up (at the start and after a change in the settings). */
export async function findSources() {
  if (!isApp) return;
  sources.server = !!currentConnection()?.token;
  try {
    sources.device = (await local<unknown[]>("roots")).length > 0;
  } catch {
    sources.device = false;
  }
}

/** The source the app plays from now. */
export function activeKind(): SourceKind {
  return usesDevice() ? "local" : "server";
}

/** Plays from the other source: the page starts again with it. The queue goes, its track ids
 * belong to the other library. */
export function switchTo(kind: SourceKind, reload: () => void = () => location.reload()) {
  if (kind === activeKind()) return;
  player.forgetQueue();
  setUsesDevice(kind === "local");
  reload();
}
