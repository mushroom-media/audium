// The click after a tap that closed a menu is eaten, and only that one. Runs without a DOM:
// the page is an EventTarget, and the click an Event.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SWALLOW_MS, swallowNextClick } from "./swallowClick";

describe("swallowNextClick", () => {
  let page: EventTarget;
  let pressed: number;
  // What the track row does: it sees the click after the capturing phase, like a bubbling listener would.
  const click = () => {
    const e = new Event("click", { cancelable: true });
    page.dispatchEvent(e);
    if (!e.defaultPrevented) pressed++;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    page = new EventTarget();
    pressed = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("keeps the first click from reaching what is under the menu", () => {
    swallowNextClick(page);
    click();
    expect(pressed).toBe(0);
  });

  it("lets the click after that through", () => {
    swallowNextClick(page);
    click();
    click();
    expect(pressed).toBe(1);
  });

  it("gives up when no click follows, so a later tap works", () => {
    swallowNextClick(page);
    vi.advanceTimersByTime(SWALLOW_MS + 1);
    click();
    expect(pressed).toBe(1);
  });
});
