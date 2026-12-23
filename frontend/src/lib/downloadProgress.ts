// How far a download set is, for the ring on album and playlist pages (DownloadStatus.svelte).

/** Circumference of the ring in the download symbol (radius 10 in a 24 px box). */
export const RING_LENGTH = 2 * Math.PI * 10;

/** Line width of the circle and the ring, the same in every phase (24 px box). */
export const RING_WIDTH = 2.2;

export type DownloadIconPhase = "idle" | "loading" | "done";

/** The symbol's phase for a set: nothing yet is idle, a running set loads, a finished one is done.
 * With failures it falls back to the arrow, since it is not "done". */
export function downloadPhase(set: { tracks: number; done: number; failed: number } | undefined): DownloadIconPhase {
  if (!set) return "idle";
  if (set.done + set.failed < set.tracks) return "loading";
  return set.failed ? "idle" : "done";
}

/** What the download symbol (DownloadIcon.svelte) draws in a phase: the arrow, the ring (and how
 * far it is, 0..1) and the tick. Idle shows the arrow; loading hides it and shows the ring; done
 * shows the full ring and the tick. */
export function downloadIconPhase(phase: DownloadIconPhase, percent: number) {
  return {
    arrow: phase === "idle",
    ringShown: phase !== "idle",
    ring: phase === "done" ? 1 : Math.max(0, Math.min(100, percent)) / 100,
    done: phase === "done",
  };
}

/** Share of the set's tracks that came or failed, in whole percent (0..100). 100 only once all
 * are through, so a ring at 99 % never looks finished while one track still loads. */
export function downloadPercent(set: { tracks: number; done: number; failed: number }): number {
  if (set.tracks <= 0) return 100;
  const through = Math.min(set.tracks, set.done + set.failed);
  if (through >= set.tracks) return 100;
  return Math.min(99, Math.floor((through / set.tracks) * 100));
}
