import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { longPressMenu } from "./longPress";

// The tests run without a DOM: a node that is an EventTarget and a mouse event that is an Event.
class FakeMouseEvent extends Event {
  clientX: number;
  clientY: number;
  constructor(type: string, init: { bubbles?: boolean; cancelable?: boolean; clientX?: number; clientY?: number } = {}) {
    super(type, init);
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
  }
}
vi.stubGlobal("MouseEvent", FakeMouseEvent);

function pointer(type: string, init: { x?: number; y?: number; pointerType?: string } = {}) {
  const e = new FakeMouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 5, clientY: init.y ?? 5 });
  Object.assign(e, { pointerType: init.pointerType ?? "touch", isPrimary: true });
  return e;
}

describe("longPressMenu", () => {
  let node: HTMLElement;
  let menus: FakeMouseEvent[];
  let action: ReturnType<typeof longPressMenu>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_AUDIUM_APP", "1");
    node = new EventTarget() as HTMLElement;
    menus = [];
    node.addEventListener("contextmenu", (e) => menus.push(e as FakeMouseEvent));
    action = longPressMenu(node);
  });
  afterEach(() => {
    action?.destroy();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("sends a contextmenu event to a finger held in place", () => {
    node.dispatchEvent(pointer("pointerdown", { x: 30, y: 40 }));
    vi.advanceTimersByTime(649);
    expect(menus).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(menus).toHaveLength(1);
    expect([menus[0].clientX, menus[0].clientY]).toEqual([30, 40]);
  });

  it("does not follow the link when the finger lifts after that", () => {
    node.dispatchEvent(pointer("pointerdown"));
    vi.advanceTimersByTime(700);
    const click = new FakeMouseEvent("click", { bubbles: true, cancelable: true });
    node.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const next = new FakeMouseEvent("click", { bubbles: true, cancelable: true });
    node.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });

  it("leaves a short tap, a scroll and the mouse alone", () => {
    node.dispatchEvent(pointer("pointerdown"));
    vi.advanceTimersByTime(300);
    node.dispatchEvent(pointer("pointerup"));
    node.dispatchEvent(pointer("pointerdown", { x: 5, y: 5 }));
    node.dispatchEvent(pointer("pointermove", { x: 5, y: 40 }));
    node.dispatchEvent(pointer("pointerdown", { pointerType: "mouse" }));
    vi.advanceTimersByTime(2000);
    expect(menus).toHaveLength(0);
  });

  it("does not open a second menu when the WebView sends its own event", () => {
    node.dispatchEvent(pointer("pointerdown"));
    node.dispatchEvent(new FakeMouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(2000);
    expect(menus).toHaveLength(1);
  });

  it("does nothing outside the app", () => {
    vi.stubEnv("VITE_AUDIUM_APP", "");
    const other = new EventTarget() as HTMLElement;
    expect(longPressMenu(other)).toBeUndefined();
  });
});
