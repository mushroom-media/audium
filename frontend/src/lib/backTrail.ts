// "Back" goes the way one came, but never into a detour: opening a page that is already on the
// way back (Playlist → Artist → Album A → the same Artist) cuts the way back to it, so "back" from
// there leads to the Playlist, not to Album A and the Artist again.
//
// Each history entry carries its trail: the pages "back" leads to, in order, each with the depth
// of its history entry. Pure functions here; the router (router.svelte.ts) keeps the trail in
// history.state.

export interface TrailStep {
  /** The page (its path without the query: another filter is still the same page). */
  p: string;
  /** Depth of its history entry. */
  d: number;
}

/** The trail of a page opened from the page `from` (at depth `fromDepth`, with trail `trail`). */
export function trailFor(trail: readonly TrailStep[], from: string, fromDepth: number, to: string): TrailStep[] {
  const way = [...trail, { p: from, d: fromDepth }];
  const again = way.findIndex((s) => s.p === to);
  // The page is on the way back already: it takes that place, the detour after it is gone.
  return again >= 0 ? way.slice(0, again) : way;
}

/** How many history entries "back" goes from depth `depth`: 0 means there is no way back. */
export function backSteps(trail: readonly TrailStep[], depth: number): number {
  const to = trail.at(-1);
  return to && to.d < depth ? depth - to.d : 0;
}

/** The page's path without its query, as a trail step names it. */
export function pageOf(path: string): string {
  const p = path.split(/[?#]/)[0].replace(/\/+$/, "");
  return p || "/";
}
