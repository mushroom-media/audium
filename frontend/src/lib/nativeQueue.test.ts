import { describe, expect, it } from "vitest";
import type { Track } from "./api";
import { aheadOf, followNative } from "./nativeQueue";
import * as Q from "./queue";

const track = (id: number) => ({ id, title: `T${id}` }) as unknown as Track;
const queue = (ids: number[], pos = 0, repeat: Q.Repeat = "off"): Q.Queue => ({
  ...Q.create(ids.map(track), pos),
  repeat,
});
const ids = (ts: Track[]) => ts.map((t) => t.id);

describe("the tracks the playback service gets ahead", () => {
  it("are those after the current one, at most n", () => {
    expect(ids(aheadOf(queue([1, 2, 3, 4], 1)))).toEqual([3, 4]);
    expect(ids(aheadOf(queue([1, 2, 3, 4, 5, 6], 0), 3))).toEqual([2, 3, 4]);
    expect(aheadOf(queue([1, 2], 1))).toEqual([]);
  });

  it("go round with repeat all and repeat the track with repeat one", () => {
    expect(ids(aheadOf(queue([1, 2, 3], 1, "all"), 4))).toEqual([3, 1, 2, 3]);
    expect(ids(aheadOf(queue([1, 2], 0, "one"), 3))).toEqual([1, 1, 1]);
  });

  it("follow the shuffled order", () => {
    const q = { ...queue([1, 2, 3]), order: [2, 0, 1] };
    expect(ids(aheadOf(q))).toEqual([1, 2]);
  });
});

describe("the queue follows the playback service", () => {
  it("one step on when it moved on by itself or by next in the notification", () => {
    expect(Q.current(followNative(queue([1, 2, 3]), 2, true)!)?.id).toBe(2);
    expect(Q.current(followNative(queue([1, 2, 3]), 2, false)!)?.id).toBe(2);
  });

  it("back with previous", () => {
    expect(followNative(queue([1, 2, 3], 2), 2, false)!.pos).toBe(1);
  });

  it("stays on the track that repeats", () => {
    const q = queue([1, 2], 0, "one");
    expect(followNative(q, 1, true)!.pos).toBe(0);
  });

  it("to the start with repeat all", () => {
    expect(followNative(queue([1, 2], 1, "all"), 1, true)!.pos).toBe(0);
  });

  it("finds the track when the queue changed before the service heard of it", () => {
    // Two tracks were queued in front of 3 meanwhile; the service still had 3 next.
    const q = { ...queue([1, 2, 3, 4, 5]), order: [0, 3, 4, 1, 2] };
    expect(Q.current(followNative(q, 3, true)!)?.id).toBe(3);
  });

  it("does not move for a track that is not in the queue", () => {
    expect(followNative(queue([1, 2]), 9, true)).toBeNull();
  });
});
