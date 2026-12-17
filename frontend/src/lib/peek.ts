// The play button on a playlist's cover is only there while its row or card is pointed at or has the
// keyboard focus: a long list of playlists stays as small a page as without it.

/** `use:peek={(on) => …}` on the row's link. */
export function peek(node: HTMLElement, set: (on: boolean) => void) {
  let over = false;
  const enter = () => set((over = true));
  const leave = () => {
    over = false;
    // The keyboard focus keeps it.
    set(node.contains(document.activeElement));
  };
  const focusin = () => set(true);
  const focusout = (e: FocusEvent) => {
    if (!over && !node.contains(e.relatedTarget as Node | null)) set(false);
  };
  const events = { pointerenter: enter, pointerleave: leave, focusin, focusout };
  for (const [type, fn] of Object.entries(events)) node.addEventListener(type, fn as EventListener);
  return {
    destroy() {
      for (const [type, fn] of Object.entries(events)) node.removeEventListener(type, fn as EventListener);
    },
  };
}
