// Keeping the queue of the player (queue.ts) and that of the Android playback service (native.ts)
// together: the service gets the tracks that follow, plays on by itself and says which track it
// moved to; the player then moves its queue there. Pure functions, for tests.

import type { Track } from "./api";
import * as Q from "./queue";

/** How many tracks ahead the service gets: enough to play on for a while with the WebView asleep. */
export const NATIVE_AHEAD = 10;

/** The tracks that play after the current one, as the queue would go on by itself (repeat one: the
 * same again; repeat all: from the top), at most `n`. */
export function aheadOf(q: Q.Queue, n = NATIVE_AHEAD): Track[] {
  const out: Track[] = [];
  let cur: Q.Queue | null = q;
  while (out.length < n && (cur = Q.next(cur, true))) {
    const t = Q.current(cur);
    if (!t) break;
    out.push(t);
  }
  return out;
}

/** The queue after the service moved to track `id`: one step on (by itself, or "next" in the
 * notification), or back ("previous"); if the queue changed meanwhile, wherever that track is.
 * null when it is not in the queue at all. */
export function followNative(q: Q.Queue, id: number, auto: boolean): Q.Queue | null {
  for (const s of [Q.next(q, auto), Q.next(q, false), Q.prev(q)]) if (s && Q.current(s)?.id === id) return s;
  const ids = q.order.map((i) => q.tracks[i]?.id);
  const ahead = ids.indexOf(id, q.pos + 1);
  const pos = ahead < 0 ? ids.indexOf(id) : ahead;
  return pos < 0 ? null : { ...q, pos };
}
