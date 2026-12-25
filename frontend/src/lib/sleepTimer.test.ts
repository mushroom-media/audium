import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SleepTimer, type SleepHost } from "./sleepTimer";

let clock = 0;
const state = { position: 10, track: 1 as number | null, end: 60 as number | null, paused: 0 };
const host: SleepHost = {
  position: () => state.position,
  trackId: () => state.track,
  chapterEnd: () => state.end,
  pause: () => state.paused++,
};

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  Object.assign(state, { position: 10, track: 1, end: 60, paused: 0 });
});
afterEach(() => vi.useRealTimers());

const run = (ms: number) => {
  clock += ms;
  vi.advanceTimersByTime(ms);
};

describe("sleep timer", () => {
  it("pauses after the minutes and then is off", () => {
    const changed = vi.fn();
    const timer = new SleepTimer(host, changed, () => clock);
    timer.set("5");
    expect([timer.choice, timer.left]).toEqual(["5", 300_000]);
    run(120_000);
    expect(timer.left).toBe(180_000);
    expect(state.paused).toBe(0);
    run(180_000);
    expect(state.paused).toBe(1);
    expect([timer.choice, timer.left]).toEqual(["off", null]);
    run(60_000);
    expect(state.paused).toBe(1); // done, nothing runs on
    expect(changed).toHaveBeenCalled();
  });

  it("pauses when the chapter ends", () => {
    const timer = new SleepTimer(host, undefined, () => clock);
    timer.set("chapter");
    run(5000);
    expect(state.paused).toBe(0);
    state.position = 59.7;
    run(1000);
    expect(state.paused).toBe(1);
    expect(timer.choice).toBe("off");
  });

  it("pauses when another track has begun", () => {
    const timer = new SleepTimer(host, undefined, () => clock);
    timer.set("chapter");
    state.track = 2;
    state.position = 0;
    run(1000);
    expect(state.paused).toBe(1);
  });

  it("keeps waiting for a chapter end it does not know", () => {
    const timer = new SleepTimer(host, undefined, () => clock);
    state.end = null;
    timer.set("chapter");
    state.position = 500;
    run(3000);
    expect(state.paused).toBe(0);
  });

  it("can be cancelled and replaced", () => {
    const timer = new SleepTimer(host, undefined, () => clock);
    timer.set("5");
    timer.set("off");
    run(600_000);
    expect(state.paused).toBe(0);
    timer.set("5");
    timer.set("10"); // the earlier one is gone
    run(300_000);
    expect(state.paused).toBe(0);
    run(300_000);
    expect(state.paused).toBe(1);
  });
});
