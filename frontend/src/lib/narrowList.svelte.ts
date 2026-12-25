// Whether track lists have their phone layout (the width TrackRow.svelte's stylesheet switches at).
// The column "downloaded" is left out there and its symbol stands before the artist instead.
const query = typeof matchMedia === "function" ? matchMedia("(max-width: 720px)") : null;

export const narrowList = $state({ on: query?.matches ?? false });

query?.addEventListener("change", (e) => (narrowList.on = e.matches));

/** The column "downloaded" of track lists: in the apps with a server, but not on a phone's narrow layout. */
export function downloadColumnOn(shown: boolean): boolean {
  return shown && !narrowList.on;
}
