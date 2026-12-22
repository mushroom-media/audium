// What the app has downloaded from the server it is logged in to (lib/downloads.svelte.ts fills
// it): per track its state ("queued", "loading", "done", "failed"), per set ("album:7",
// "playlist:3", "track:9", "favorites:tracks") how many of its tracks are done. Apart and tiny,
// so rows and cards can show it without loading the downloads themselves; empty in a browser.
import { activeSource } from "./source.svelte";

export const downloads = $state<{
  tracks: Record<string, string>;
  sets: Record<string, { tracks: number; done: number; failed: number }>;
  bytes: number;
  /** The part of it the automatic downloads take (what no own download holds as well). */
  autoBytes: number;
}>({ tracks: {}, sets: {}, bytes: 0, autoBytes: 0 });

/** Whether track lists get the column "downloaded": in the apps, while the music comes from a
 * server (or its downloads, offline), not with the device's own music. Never in a browser. */
export function downloadColumnShown(): boolean {
  return import.meta.env.VITE_AUDIUM_APP === "1" && activeSource().kind !== "local";
}

/** A set's state for people: nothing, loading (done of all) or downloaded. */
export function setState(key: string): { tracks: number; done: number; failed: number } | null {
  return downloads.sets[key] ?? null;
}
