// The scroll handle's maths: where the grip sits, and which position a dragged grip means.
import { describe, expect, it } from "vitest";
import { gripTop, MIN_SCREENS, needsHandle, scrollForGrip } from "./scrollHandle";

describe("needsHandle", () => {
  it("is only offered for content several screens long", () => {
    expect(needsHandle(800 * MIN_SCREENS - 1, 800)).toBe(false);
    expect(needsHandle(800 * MIN_SCREENS, 800)).toBe(true);
  });
  it("is not offered before the view has a height", () => {
    expect(needsHandle(100000, 0)).toBe(false);
  });
});

describe("gripTop", () => {
  // 10 000 px of content in an 800 px view: 9 200 px to scroll; a 600 px track with a 56 px grip.
  it("sits at the top, in the middle and at the bottom", () => {
    expect(gripTop(0, 10000, 800, 600, 56)).toBe(0);
    expect(gripTop(4600, 10000, 800, 600, 56)).toBe(272);
    expect(gripTop(9200, 10000, 800, 600, 56)).toBe(544);
  });
  it("stays on the track when the scroll position overshoots or is negative", () => {
    expect(gripTop(99999, 10000, 800, 600, 56)).toBe(544);
    expect(gripTop(-50, 10000, 800, 600, 56)).toBe(0);
  });
  it("stays at the top when nothing can scroll or the track is not measured yet", () => {
    expect(gripTop(0, 500, 800, 600, 56)).toBe(0);
    expect(gripTop(300, 10000, 800, 0, 56)).toBe(0);
  });
});

describe("scrollForGrip", () => {
  it("maps the ends and the middle of the track to the ends and the middle of the list", () => {
    expect(scrollForGrip(0, 10000, 800, 600, 56)).toBe(0);
    expect(scrollForGrip(272, 10000, 800, 600, 56)).toBe(4600);
    expect(scrollForGrip(544, 10000, 800, 600, 56)).toBe(9200);
  });
  it("clamps a finger that went past either end of the track", () => {
    expect(scrollForGrip(-30, 10000, 800, 600, 56)).toBe(0);
    expect(scrollForGrip(900, 10000, 800, 600, 56)).toBe(9200);
  });
  it("does nothing on a track no longer than the grip", () => {
    expect(scrollForGrip(10, 10000, 800, 40, 56)).toBe(0);
  });
  it("is the inverse of gripTop", () => {
    for (const s of [0, 1234, 5000, 9200]) expect(scrollForGrip(gripTop(s, 10000, 800, 600, 56), 10000, 800, 600, 56)).toBeCloseTo(s);
  });
});
