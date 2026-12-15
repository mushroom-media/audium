/** Puts the focus on a heading, e.g. of the step that replaced the pressed button: a screen reader
 * reads it and Tab goes on from there. */
export function focusHeading(heading: HTMLElement | null) {
  if (!heading) return;
  heading.tabIndex = -1; // focusable by script, not a stop for Tab
  heading.focus({ preventScroll: true });
}
