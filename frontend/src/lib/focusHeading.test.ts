import { describe, expect, it, vi } from "vitest";
import { focusHeading } from "./focusHeading";

describe("focusHeading", () => {
  it("focuses the heading without making it a stop for Tab, and without scrolling", () => {
    const heading = { tabIndex: 0, focus: vi.fn() };
    focusHeading(heading as unknown as HTMLElement);
    expect(heading.tabIndex).toBe(-1);
    expect(heading.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("does nothing without a heading", () => {
    expect(() => focusHeading(null)).not.toThrow();
  });
});
