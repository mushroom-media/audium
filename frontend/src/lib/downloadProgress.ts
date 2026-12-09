// How far a download set is, for the ring on album and playlist pages (DownloadStatus.svelte).

/** Share of the set's tracks that came or failed, in whole percent (0..100). 100 only once all
 * are through, so a ring at 99 % never looks finished while one track still loads. */
export function downloadPercent(set: { tracks: number; done: number; failed: number }): number {
  if (set.tracks <= 0) return 100;
  const through = Math.min(set.tracks, set.done + set.failed);
  if (through >= set.tracks) return 100;
  return Math.min(99, Math.floor((through / set.tracks) * 100));
}
