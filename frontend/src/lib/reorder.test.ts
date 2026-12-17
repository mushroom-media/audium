import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlaylistItem, Track } from "./api";
import * as Q from "./queue";
import { focusMoved, moveInPlaylist, moveQueueEntry, queueMove, queueRowMenu, reorderActions } from "./reorder";

const track = (id: number) => ({ id, title: `T${id}` }) as Track;
const labels = (index: number, total: number) => reorderActions(index, total, () => {}).map((a) => a.label);

describe("reorderActions", () => {
  it("offers all four moves in the middle of a list", () => {
    expect(labels(2, 5)).toEqual(["Nach oben", "Nach unten", "An den Anfang", "Ans Ende"]);
  });

  it("leaves out what would change nothing", () => {
    expect(labels(0, 5)).toEqual(["Nach unten", "Ans Ende"]);
    expect(labels(4, 5)).toEqual(["Nach oben", "An den Anfang"]);
    expect(labels(0, 1)).toEqual([]);
  });

  it("moves to the neighbour, the start and the end", () => {
    const run = vi.fn();
    for (const a of reorderActions(2, 5, run)) a.run();
    expect(run.mock.calls.map((c) => c[0])).toEqual([1, 3, 0, 4]);
  });
});

describe("the queue's menu", () => {
  const q = Q.create([1, 2, 3, 4, 5].map(track), 1); // 1 played, 2 plays, 3 4 5 follow

  it("says where the entry went, counted from the first upcoming one", () => {
    expect(queueMove(q, 2, 3, 3)).toEqual({ at: 2, target: 3, said: "„T3“ auf Platz 2 verschoben" });
    expect(queueMove(q, 2, 3, 99)?.target).toBe(4); // kept inside the queue
    expect(queueMove(q, 4, 5, 0)?.target).toBe(2); // not before the playing track
  });

  it("follows the entry when the queue changed meanwhile, and gives up when it is gone", () => {
    const changed = Q.playNext(q, [track(9)]); // 9 now comes first, 3 is one further
    expect(queueMove(changed, 2, 3, 3)?.at).toBe(3);
    expect(queueMove(q, 2, 77, 3)).toBeNull();
  });

  it("builds the menu of a row with its entries, taking positions into account", () => {
    const run = { remove: vi.fn(), move: vi.fn() };
    const menu = queueRowMenu(q, 1, run);
    expect(menu.kind === "tracks" && menu.tracks.map((x) => x.id)).toEqual([4]);
    if (menu.kind !== "tracks") throw new Error("tracks");
    menu.remove?.();
    expect(run.remove).toHaveBeenCalledWith(3, 4);
    const [up, , start, end] = menu.actions ?? [];
    up.run();
    start.run();
    end.run();
    expect(run.move.mock.calls).toEqual([
      [3, 4, 2],
      [3, 4, 2],
      [3, 4, 4],
    ]);
  });
});

describe("moving a playlist item", () => {
  const items = [10, 20, 30, 40].map((id) => ({ item_id: id, track: track(id) }) as PlaylistItem);
  const setup = () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const slice = vi.fn(async (start: number, count: number) => items.slice(start, start + count));
    const move = (from: number, to: number) => moveInPlaylist({ from, to, get: (i) => items[i], slice, send });
    return { send, slice, move };
  };

  it("goes behind the item before the target when moving up, behind the one at the target when moving down", async () => {
    const { send, move } = setup();
    expect(await move(2, 1)).toBe(true);
    expect(send).toHaveBeenLastCalledWith(30, 10, "„T30“ auf Platz 2 verschoben");
    await move(1, 3);
    expect(send).toHaveBeenLastCalledWith(20, 40, "„T20“ auf Platz 4 verschoben");
  });

  it("goes first with no item to go behind, without asking for one", async () => {
    const { send, slice, move } = setup();
    await move(3, 0);
    expect(send).toHaveBeenCalledWith(40, null, expect.any(String));
    expect(slice).not.toHaveBeenCalled();
  });

  it("does nothing for a missing item or the same place", async () => {
    const { send, move } = setup();
    expect(await move(9, 0)).toBe(false);
    expect(await move(1, 1)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("focusMoved", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("focuses the element once the wait is over, and does nothing when it is not drawn", async () => {
    const focus = vi.fn();
    const querySelector = vi.fn((s: string) => (s === ".here" ? { focus } : null));
    vi.stubGlobal("document", { querySelector });
    await focusMoved(".here");
    await focusMoved(".gone", 5);
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe("moveQueueEntry", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("moves, says where, and focuses the entry's new row", async () => {
    vi.useFakeTimers();
    const focus = vi.fn();
    const querySelector = vi.fn((s: string) => (s.includes('"1"') ? { focus } : null));
    vi.stubGlobal("document", { querySelector });
    const player = { queue: Q.create([1, 2, 3, 4].map(track), 0), move: vi.fn() };
    const notify = vi.fn();
    const done = moveQueueEntry(player, 1, 2, 2, notify);
    await vi.advanceTimersByTimeAsync(300);
    await done;
    vi.useRealTimers();
    expect(player.move).toHaveBeenCalledWith(1, 2);
    expect(notify).toHaveBeenCalledWith("„T2“ auf Platz 2 verschoben");
    expect(focus).toHaveBeenCalled();
  });

  it("does nothing when the entry is gone", async () => {
    const player = { queue: Q.create([1, 2].map(track), 0), move: vi.fn() };
    await moveQueueEntry(player, 1, 99, 1, vi.fn());
    expect(player.move).not.toHaveBeenCalled();
  });
});
