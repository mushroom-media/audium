// A long press on a link opens audium's menu in the Android app. The WebView sends no
// `contextmenu` event for a finger held on a link (found with the Android e2e test: the page got
// pointerdown, touchstart and pointerup, nothing more), so the menus of the cards would never open
// there. The press is told here and handed to the element's own `oncontextmenu`, as the event it
// would have got.

/** Close to what Android takes for a long press (500 ms), a little later so that a WebView that
 * does send the event gets there first and the menu opens once. */
const HOLD_MS = 650;
/** A finger that moves further than this is scrolling, not pressing (CSS pixels). */
const SLOP = 10;

export function longPressMenu(node: HTMLElement): { destroy(): void } | void {
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let from = { x: 0, y: 0 };
  let fired = false;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || !e.isPrimary) return;
    cancel();
    fired = false;
    from = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      timer = undefined;
      fired = true;
      node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: from.x, clientY: from.y }));
    }, HOLD_MS);
  };
  const move = (e: PointerEvent) => {
    if (timer && Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP) cancel();
  };
  // The finger lifting after the menu opened must not also follow the link.
  const click = (e: MouseEvent) => {
    if (!fired) return;
    fired = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const listeners: [string, EventListener, boolean?][] = [
    ["pointerdown", down as EventListener],
    ["pointermove", move as EventListener],
    ["pointerup", cancel],
    ["pointercancel", cancel],
    ["contextmenu", cancel],
    ["click", click as EventListener, true],
  ];
  for (const [type, fn, capture] of listeners) node.addEventListener(type, fn, capture);
  return {
    destroy() {
      cancel();
      for (const [type, fn, capture] of listeners) node.removeEventListener(type, fn, capture);
    },
  };
}
