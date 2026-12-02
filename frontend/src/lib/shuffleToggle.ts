import type { QueueSource } from "./player.svelte";

/** Where a page's "shuffle" button plays from: the source.ref its list plays under, or for pages
 * without one (an artist) the source.path. */
export interface ShuffleTarget {
  ref?: string;
  path?: string;
}

/** Whether the queue plays this page's list right now, playing or paused. Then the page's shuffle
 * button only switches the queue's shuffle mode instead of starting the list over. A radio of the
 * same album has its own order and does not count. */
export function playsFrom(source: QueueSource | null, radio: boolean, target: ShuffleTarget): boolean {
  if (!source || radio) return false;
  if (target.ref) return source.ref === target.ref;
  return !!target.path && !source.ref && source.path === target.path;
}
