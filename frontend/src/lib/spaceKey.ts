// Elements that do something with the Space key themselves: Space presses a button, ticks a
// checkbox, picks a menu item, opens a <details>. The play/pause shortcut must leave them alone.
const SPACE_ROLES = new Set([
  "button",
  "checkbox",
  "switch",
  "radio",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "treeitem",
  "gridcell",
  "combobox",
  "listbox",
]);

export function usesSpace(el: HTMLElement): boolean {
  if (el.isContentEditable || ["INPUT", "SELECT", "TEXTAREA", "BUTTON", "SUMMARY"].includes(el.tagName)) return true;
  return SPACE_ROLES.has(el.getAttribute("role") ?? "");
}

// True when a key event is a Space press that belongs to the focused control, so the global
// play/pause shortcut must not take it.
export function spaceBelongsToControl(e: { key: string; target: EventTarget | null }): boolean {
  if (e.key !== " ") return false;
  const target = e.target as HTMLElement | null;
  return target !== null && usesSpace(target);
}
