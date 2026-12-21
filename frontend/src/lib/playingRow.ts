// Which row of a list shows that it plays. The "playing" animation belongs to the list the queue
// was started from, and there to the very row that plays (a playlist may hold a track twice);
// another list with the same track only highlights its number, and a click there starts it anew
// from that list.

export type RowPlaying = "here" | "elsewhere" | null;

export interface PlayingNow {
  /** The player's current track. */
  current: { id: number } | null;
  /** Where the queue comes from (player.source.ref), e.g. "album:3". */
  sourceRef: string | null | undefined;
  /** The current track's place in the list it was started from (null: not known). */
  index: number | null;
}

/** `listRef`: the source.ref the list plays under (none for views without one, e.g. "recently
 * played"); `index`: the row's place in it, as the list hands it to the player. */
export function rowPlaying(now: PlayingNow, trackId: number | undefined, listRef?: string, index?: number): RowPlaying {
  if (trackId === undefined || now.current?.id !== trackId) return null;
  if (!listRef || now.sourceRef !== listRef) return "elsewhere";
  if (index !== undefined && now.index !== null && index !== now.index) return "elsewhere";
  return "here";
}

/** What the sidebar shows next to a list: it plays, it is paused, or nothing (another source, or
 * a playback error: then it must not claim to play). */
export function listState(s: { ref?: string | null; playing: boolean; error: string | null }, listRef: string): "playing" | "paused" | null {
  if (!s.ref || s.ref !== listRef || s.error) return null;
  return s.playing ? "playing" : "paused";
}
