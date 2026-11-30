// Where a context menu opens, when the app keeps the browser's own menu, and moving through
// the menu with the keyboard. Kept free of the DOM so it can be tested on its own.

/** Where the menu wants to be: from `x` to the right (`start`) or to the left (`end`), from `y`
 * downwards, or ending at `above` when there is no room below. */
export interface Anchor {
  x: number;
  y: number;
  above: number;
  align: "start" | "end";
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface OpeningEvent {
  type: string;
  clientX: number;
  clientY: number;
  /** contextmenu is a PointerEvent; "" when it came from the keyboard. */
  pointerType?: string;
  /** Number of clicks; 0 for a click made with Enter or Space. */
  detail?: number;
}

/** The context menu key (Shift+F10), or Enter/Space on the … button. */
export function openedByKeyboard(e: OpeningEvent): boolean {
  if (e.type === "contextmenu") return e.pointerType === "" || (e.clientX === 0 && e.clientY === 0);
  return e.detail === 0;
}

/** A right-click opens the menu at the mouse. The … button and the context menu key open it
 * below the element, right-aligned, like before. */
export function menuAnchor(e: OpeningEvent, element: Box | null): Anchor {
  if ((e.type === "contextmenu" && !openedByKeyboard(e)) || !element) {
    return { x: e.clientX, y: e.clientY, above: e.clientY, align: "start" };
  }
  return { x: element.right, y: element.bottom + 4, above: element.top - 4, align: "end" };
}

/** Top-left corner of the menu: next to the anchor, flipped where it would leave the screen. */
export function placeMenu(
  anchor: Anchor,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
): { left: number; top: number } {
  const { width: w, height: h } = size;
  const fitsRight = anchor.x + w <= viewport.width - margin;
  const fitsLeft = anchor.x - w >= margin;
  let left = anchor.align === "start" ? (fitsRight || !fitsLeft ? anchor.x : anchor.x - w) : fitsLeft || !fitsRight ? anchor.x - w : anchor.x;
  left = Math.max(margin, Math.min(left, viewport.width - w - margin));

  let top: number;
  if (anchor.y + h <= viewport.height - margin) top = anchor.y;
  else if (anchor.above - h >= margin) top = anchor.above - h;
  else top = Math.max(margin, viewport.height - h - margin);
  return { left, top };
}

// Inputs that hold text; sliders, checkboxes and the like have nothing to copy or paste.
const TEXT_INPUTS = new Set(["text", "search", "email", "password", "url", "tel", "number"]);

/** In text fields and on selected text the app keeps the browser's menu (copy, paste). */
export function keepNativeMenu(
  target: { closest(selector: string): { tagName: string; type?: string } | null } | null,
  selectedText: string,
): boolean {
  if (selectedText.trim()) return true;
  const field = target?.closest('input, textarea, [contenteditable]:not([contenteditable="false"])');
  if (!field) return false;
  return field.tagName !== "INPUT" || TEXT_INPUTS.has((field.type || "text").toLowerCase());
}

/** The item to focus after a key in an open menu, or null when the key does not move. */
export function moveFocus(key: string, current: number, count: number): number | null {
  if (!count) return null;
  switch (key) {
    case "ArrowDown":
      return current < 0 ? 0 : (current + 1) % count;
    case "ArrowUp":
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
