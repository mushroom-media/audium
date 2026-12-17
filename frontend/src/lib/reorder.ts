// The menu entries that move one entry of a list (a playlist, the queue) without dragging:
// the keyboard and screen reader way to reorder (WCAG 2.5.7).

import { t } from "./i18n.svelte";
import type { MenuAction } from "./ui.svelte";

/** Entries for the item at `index` of `total`; only those that change something. `run(to)` moves
 * it so that it ends up at index `to`. */
export function reorderActions(index: number, total: number, run: (to: number) => void): MenuAction[] {
  const actions: MenuAction[] = [];
  if (index > 0) {
    actions.push({ icon: "chevron-up", label: t("Nach oben"), run: () => run(index - 1) });
  }
  if (index < total - 1) {
    actions.push({ icon: "chevron-down", label: t("Nach unten"), run: () => run(index + 1) });
  }
  if (index > 0) {
    actions.push({ icon: "chevron-up", label: t("An den Anfang"), run: () => run(0) });
  }
  if (index < total - 1) {
    actions.push({ icon: "chevron-down", label: t("Ans Ende"), run: () => run(total - 1) });
  }
  return actions;
}
