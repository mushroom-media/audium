// Narrow desktop windows: the queue lies over the page instead of taking a column of its own (the
// layout is in App.svelte, with the same widths). Phones cover the whole page with it.
export const QUEUE_OVER_PAGE = "(min-width: 861px) and (max-width: 1279px)";

/** WCAG 2.4.11: what gets the keyboard focus in the page must not stay hidden under the queue, so
 * the queue makes way. A click does not: it lands on what is visible. */
export function queueMustClose(target: EventTarget | null): boolean {
  if (typeof matchMedia !== "function" || !matchMedia(QUEUE_OVER_PAGE).matches) return false;
  return !!(target as Element | null)?.matches?.(":focus-visible");
}
