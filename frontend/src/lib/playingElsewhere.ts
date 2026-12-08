// "Plays on <device>": which other device of this user to point out while this one plays nothing
// (RemoteStrip.svelte), with a tap to steer it. Kept apart from the component so it can be tested.

export interface ElsewhereDevice {
  id: string;
  online: boolean;
  status: { playing: boolean } | null;
}

/** The other devices seen playing, in the order they started (a Map keeps the order it was
 * filled in); false once the notice was closed with ×. Kept small: the gate counts every byte. */
export type Elsewhere = Map<string, boolean>;

/** Takes in the device list and returns the device to point out: of those playing and not
 * closed, the one that started last; none while this device plays itself. A device that stops,
 * goes offline or is gone is forgotten, × included, so its next playback is pointed out again. */
export function pick<D extends ElsewhereDevice>(seen: Elsewhere, list: D[], selfId: string, selfPlaying: boolean): D | null {
  const playing = new Map(list.filter((d) => d.id !== selfId && d.online && d.status?.playing).map((d) => [d.id, d]));
  for (const id of seen.keys()) if (!playing.has(id)) seen.delete(id);
  for (const id of playing.keys()) if (!seen.has(id)) seen.set(id, true);
  let best: D | null = null;
  if (!selfPlaying) for (const [id, open] of seen) if (open) best = playing.get(id)!;
  return best;
}
