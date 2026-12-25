// The maths of the scroll handle (ScrollHandle.svelte): where the grip sits for a scroll position,
// and which scroll position a dragged grip stands for. Kept apart so it can be tested without a browser.

/** Show the handle once the content is this many screens long: short lists scroll fine without. */
export const MIN_SCREENS = 4;

/** Is the content long enough for a handle? */
export function needsHandle(total: number, viewport: number): boolean {
  return viewport > 0 && total >= viewport * MIN_SCREENS;
}

/** How far the content can scroll. */
function range(total: number, viewport: number): number {
  return Math.max(0, total - viewport);
}

/** The top edge of the grip (0 … track - grip) for a scroll position. */
export function gripTop(scrollTop: number, total: number, viewport: number, track: number, grip: number): number {
  const r = range(total, viewport);
  if (r === 0) return 0;
  const free = Math.max(0, track - grip);
  return Math.min(1, Math.max(0, scrollTop / r)) * free;
}

/** The scroll position for a grip whose top edge is at `top` (the inverse of gripTop). */
export function scrollForGrip(top: number, total: number, viewport: number, track: number, grip: number): number {
  const free = track - grip;
  if (free <= 0) return 0;
  return Math.min(1, Math.max(0, top / free)) * range(total, viewport);
}
