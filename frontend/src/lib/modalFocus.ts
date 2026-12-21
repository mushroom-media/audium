// Small DOM rules of the full-screen "now playing" view and the menu opened inside it, kept here
// so they can be tested without a browser.
import { tick } from "svelte";

type Finder = Pick<Document, "querySelector">;

/** The aria-modal dialog that is open, if any. */
export function openModal(doc: Finder): HTMLElement | null {
  return doc.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
}

/** A menu opened over a modal dialog moves into it: screen readers hide everything outside an
 * aria-modal dialog, so a menu left outside would be silent. Returns whether it moved. */
export function moveIntoModal(node: Node, doc: Finder): boolean {
  const dialog = openModal(doc);
  if (!dialog || dialog.contains(node)) return false;
  dialog.appendChild(node);
  return true;
}

/** Svelte action for the menu: see moveIntoModal. */
export function inModal(node: HTMLElement) {
  moveIntoModal(node, document);
}

/** Escape closes the topmost thing only. While a menu is open it is the menu's (it closes itself
 * on the same key), so the view under it stays. Asked before the menu handles the key. */
export function closesOnEscape(e: Pick<KeyboardEvent, "key">, ui: { menu: unknown }): boolean {
  return e.key === "Escape" && !ui.menu;
}

/** The first visible button of the queue (side panel, or page on phones: its back or close button). */
export function queueTarget(doc: Pick<Document, "querySelectorAll">): HTMLElement | null {
  const buttons = [...doc.querySelectorAll<HTMLElement>(".queue button")];
  return buttons.find((b) => b.offsetParent !== null) ?? null;
}

/** Puts the focus into the queue once it is on the page; false if it does not come. The queue's code
 * loads when it is first opened, so it may take a moment (`tries` of 50 ms). */
export async function focusQueueSoon(doc: Pick<Document, "querySelectorAll">, tries = 20): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    await tick();
    const target = queueTarget(doc);
    if (target) {
      target.focus({ preventScroll: true });
      return true;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

/** A closing dialog hands the focus back to what opened it, unless the focus has been put
 * somewhere on purpose meanwhile (into the queue). A menu it holds closes with it. */
export function leaveDialog(opener: HTMLElement | null, doc: Pick<Document, "activeElement" | "body">, ui: { menu: unknown }): boolean {
  ui.menu = null;
  const at = doc.activeElement;
  const lost = !at || at === doc.body || !at.isConnected;
  if (!lost || !opener?.isConnected) return false;
  opener.focus();
  return true;
}
