// What the app has downloaded from the server it is logged in to (lib/downloads.svelte.ts fills
// it): per track its state ("queued", "loading", "done", "failed"), per set ("album:7",
// "playlist:3", "track:9", "favorites:tracks") how many of its tracks are done. Apart and tiny,
// so rows and cards can show it without loading the downloads themselves; empty in a browser.
export const downloads = $state<{
  tracks: Record<string, string>;
  sets: Record<string, { tracks: number; done: number; failed: number }>;
  bytes: number;
}>({ tracks: {}, sets: {}, bytes: 0 });

/** A set's state for people: nothing, loading (done of all) or downloaded. */
export function setState(key: string): { tracks: number; done: number; failed: number } | null {
  return downloads.sets[key] ?? null;
}
