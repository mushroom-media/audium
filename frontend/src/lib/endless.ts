// Endless playback (a user setting): a queue that runs out goes on as a radio station. Pure
// functions, so the player only asks "is it over?" and "which station?".

import type { Track } from "./api";
import type { QueueSource } from "./player.svelte";
import * as Q from "./queue";

export type RadioKind = "track" | "album" | "artist";

/** The station's own page: a temporary playlist of the mix. */
export const radioPath = (kind: RadioKind, id: number) => `/radio/${kind}/${id}`;

/** The queue has nothing more to play on its own: no next track, no repeat, and neither a pool
 * nor a radio station that is still to add more. */
export function runsOut(q: Q.Queue, more: { pool: boolean; station: boolean }): boolean {
  return !!Q.current(q) && Q.next(q, true) === null && !more.pool && !more.station;
}

/** The station to go on with: from the album that played; from anything else (a playlist, a
 * list, a station that had nothing more to add) from the last track. */
export function endlessStation(source: QueueSource | null, last: Track | null): { url: string; source: QueueSource } | null {
  const album = source?.ref?.match(/^album:(\d+)$/);
  const seed: [RadioKind, number, string] | null =
    album && source ? ["album", +album[1], source.name] : last ? ["track", last.id, last.title] : null;
  if (!seed) return null;
  const [kind, id, name] = seed;
  return {
    url: `/${kind}s/${id}/radio`,
    source: { kind: "Radio", name, path: radioPath(kind, id), ref: `radio:${kind}:${id}` },
  };
}

/** A station started on the track that is current already keeps playing it (radio from the
 * song that plays: no reload, the position stays). Any other start begins anew. */
export function keepsCurrent(tracks: readonly Track[], start: number, current: Track | null): boolean {
  return !!current && tracks[start]?.id === current.id;
}
