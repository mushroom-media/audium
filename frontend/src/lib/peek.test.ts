import { describe, expect, it, vi } from "vitest";
import { peek } from "./peek";

/** A stand-in for the row: it keeps the listeners; `inside`: what counts as part of it. */
function row(inside: unknown[]) {
  const listeners = new Map<string, (e?: unknown) => void>();
  const node = {
    addEventListener: (type: string, fn: (e?: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    contains: (el: unknown) => inside.includes(el),
  } as unknown as HTMLElement;
  return { node, listeners, fire: (type: string, e?: unknown) => listeners.get(type)?.(e) };
}

describe("peek", () => {
  const button = {};

  it("shows while the pointer is on the row", () => {
    vi.stubGlobal("document", { activeElement: null });
    const set = vi.fn();
    const r = row([button]);
    peek(r.node, set);
    r.fire("pointerenter");
    expect(set).toHaveBeenLastCalledWith(true);
    r.fire("pointerleave");
    expect(set).toHaveBeenLastCalledWith(false);
    vi.unstubAllGlobals();
  });

  it("stays while the keyboard focus is inside, and goes when it leaves", () => {
    vi.stubGlobal("document", { activeElement: button });
    const set = vi.fn();
    const r = row([button]);
    peek(r.node, set);
    r.fire("focusin");
    r.fire("pointerenter");
    r.fire("pointerleave");
    expect(set).toHaveBeenLastCalledWith(true);
    set.mockClear();
    r.fire("focusout", { relatedTarget: button }); // moved onto the button: still inside
    expect(set).not.toHaveBeenCalled();
    r.fire("focusout", { relatedTarget: {} });
    expect(set).toHaveBeenLastCalledWith(false);
    vi.unstubAllGlobals();
  });

  it("lets go of its listeners", () => {
    const r = row([]);
    peek(r.node, vi.fn()).destroy();
    expect(r.listeners.size).toBe(0);
  });
});
