// "Plays on <device>": which other device of this user to point out while this one plays nothing
// (RemoteStrip.svelte), with a tap to steer it. Kept apart from the component so it can be tested.

export interface ElsewhereDevice {
  id: string;
  online: boolean;
  status: { playing: boolean } | null;
}

/** What this device has seen: since when each other device plays, and which notices were closed. */
export interface Elsewhere {
  /** Device id -> when it was first seen playing (in this playback). */
  started: Map<string, number>;
  /** Closed with ×: only for this playback, the next one shows again. */
  dismissed: Set<string>;
}

export const newElsewhere = (): Elsewhere => ({ started: new Map(), dismissed: new Set() });

const isPlaying = (d: ElsewhereDevice) => d.online && !!d.status?.playing;

/** Takes in the device list: a device that starts playing gets its start time; one that stops,
 * goes offline or is gone forgets it and its ×, so its next playback is pointed out again. */
export function observe(seen: Elsewhere, list: ElsewhereDevice[], selfId: string, now: number): void {
  const playing = new Set(list.filter((d) => d.id !== selfId && isPlaying(d)).map((d) => d.id));
  for (const id of playing) if (!seen.started.has(id)) seen.started.set(id, now);
  for (const id of [...seen.started.keys()]) {
    if (!playing.has(id)) {
      seen.started.delete(id);
      seen.dismissed.delete(id);
    }
  }
}

/** The device to point out: of those playing and not closed, the one that started last; none
 * while this device plays itself. */
export function pick<D extends ElsewhereDevice>(seen: Elsewhere, list: D[], selfId: string, selfPlaying: boolean): D | null {
  if (selfPlaying) return null;
  let best: D | null = null;
  let bestStart = -Infinity;
  for (const d of list) {
    if (d.id === selfId || !isPlaying(d) || seen.dismissed.has(d.id)) continue;
    const start = seen.started.get(d.id) ?? 0;
    if (start >= bestStart) {
      best = d;
      bestStart = start;
    }
  }
  return best;
}
