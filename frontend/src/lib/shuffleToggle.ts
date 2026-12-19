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

/** What a page's shuffle button shows: while its list is in the queue the queue's mode, else (for
 * lists that play as remembered) the remembered setting. An album always starts in order, so its
 * button does not follow the setting and only shows a running, shuffled album. */
export function shuffleShown(current: boolean, queueShuffle: boolean, pref: boolean, followsPref: boolean): boolean {
  if (current) return queueShuffle;
  return followsPref && pref;
}

/** What a click does: switch the queue's mode (list plays), switch the remembered setting (list
 * does not play, follows the setting) or start the list shuffled (album). */
export function shuffleClick(
  player: { shufflePref: boolean; toggleShuffle(): void; setShufflePref(on: boolean): void },
  current: boolean,
  followsPref: boolean,
  start: () => void,
): void {
  if (current) player.toggleShuffle();
  else if (followsPref) player.setShufflePref(!player.shufflePref);
  else start();
}
