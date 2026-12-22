// The menu entries that move one entry of a list (a playlist, the queue) without dragging:
// the keyboard and screen reader way to reorder (WCAG 2.5.7).

import { t } from "./i18n.svelte";
import type { PlaylistItem } from "./api";
import * as Q from "./queue";
import type { Queue } from "./queue";
import type { MenuAction, MenuSubject } from "./ui.svelte";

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

/** Where a queue entry goes and what is said about it. Positions count from the first upcoming one. */
export interface QueueMove {
  at: number;
  target: number;
  said: string;
}

/** "Move up" and the like in the queue's menu: the queue may have changed while the menu was open,
 * so the entry is looked up again, and `to` (an order position) is kept inside the upcoming ones.
 * The title comes from the entry itself: another device's queue changes only once it reports back. */
export function queueMove(q: Queue, orderPos: number, trackId: number, to: number): QueueMove | null {
  const at = Q.findUpcoming(q, orderPos, trackId);
  if (at === null) return null;
  const first = q.pos + 1;
  const target = Math.min(Math.max(to, first), q.order.length - 1);
  const title = Q.upcoming(q).find((u) => u.orderPos === at)?.track.title ?? "";
  return { at, target, said: t("„{title}“ auf Platz {n} verschoben", { title, n: target - first + 1 }) };
}

/** The menu of the queue's row `i` (0 = the first upcoming entry). */
export function queueRowMenu(
  q: Queue,
  i: number,
  run: { remove: (orderPos: number, trackId: number) => void; move: (orderPos: number, trackId: number, to: number) => void },
): MenuSubject {
  const u = Q.upcoming(q)[i];
  const first = q.pos + 1;
  return {
    kind: "tracks",
    tracks: [u.track],
    remove: () => run.remove(u.orderPos, u.track.id),
    actions: reorderActions(i, q.order.length - first, (to) => run.move(u.orderPos, u.track.id, first + to)),
  };
}

/** What moving a playlist item needs: its list, and how to tell the server. */
export interface PlaylistMove {
  from: number;
  to: number;
  get: (index: number) => PlaylistItem | undefined;
  /** Items [start, start+count), fetching what is not loaded. */
  slice: (start: number, count: number) => Promise<PlaylistItem[]>;
  send: (itemId: number, afterItemId: number | null, said: string) => Promise<unknown>;
}

/** Move the item at `from` so that it ends up at `to`. The server wants the item it goes behind,
 * counted without the moving one; that neighbour may be on a page that is not loaded yet. */
export async function moveInPlaylist({ from, to, get, slice, send }: PlaylistMove): Promise<boolean> {
  const moving = get(from);
  if (!moving || from === to) return false;
  const afterIndex = to < from ? to - 1 : to;
  const after = afterIndex >= 0 ? (await slice(afterIndex, 1))[0] : null;
  const said = t("„{title}“ auf Platz {n} verschoben", { title: moving.track.title, n: to + 1 });
  await send(moving.item_id, after?.item_id ?? null, said);
  return true;
}

/** Put the focus on `selector` once the list has been drawn again (`wait`: ms, for a queue that
 * another device has to report back). The menu gave it back to the button of the old row. */
export async function focusMoved(selector: string, wait = 0): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, wait));
  document.querySelector<HTMLElement>(selector)?.focus();
}

/** The menu's move in the queue: the player moves it, the notice says where it went, and the focus
 * follows (on another device's queue after it has reported back; the menu gave the focus back to
 * the button of the old row). */
export async function moveQueueEntry(
  player: { queue: Queue; move: (from: number, to: number) => void },
  orderPos: number,
  trackId: number,
  to: number,
  notify: (text: string) => void,
): Promise<void> {
  const m = queueMove(player.queue, orderPos, trackId, to);
  if (!m) return;
  player.move(m.at, m.target);
  notify(m.said);
  await focusMoved(`.panel [data-more="${m.target - player.queue.pos - 1}"]`, 300);
}
