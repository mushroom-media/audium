// The app's two sources (product decision of 2026-11-03, ticket assumption 1): the device's own
// music and an audium server. With a server and music on the device they were switched at the
// top, one at a time; since the ticket "gemeinsame Bibliothek" the server's mode shows both
// together (mixedLibrary.svelte.ts), unless the user switches that off. Playing the device's music
// without a server stays as it was: no account, no server.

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
  await syncMixed();
}

/** The mixed library is on when there is a server to be logged in to and music on the device. */
async function syncMixed() {
  const { disableMixed, enableMixed, mixedWanted } = await import("./mixedLibrary.svelte");
  try {
    if (sources.device && sources.server && !usesDevice() && mixedWanted()) await enableMixed();
    else disableMixed();
  } catch {
    // The device's library does not answer: the server alone, as before.
    disableMixed();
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
