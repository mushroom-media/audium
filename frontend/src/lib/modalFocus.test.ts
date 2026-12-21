import { afterEach, describe, expect, it, vi } from "vitest";
import { closesOnEscape, focusQueueSoon, inModal, leaveDialog, moveIntoModal, openModal, queueTarget } from "./modalFocus";

function fakeDialog(contains = false) {
  return { appendChild: vi.fn(), contains: vi.fn(() => contains) };
}

afterEach(() => vi.unstubAllGlobals());

describe("openModal", () => {
  it("asks for the aria-modal dialog", () => {
    const querySelector = vi.fn(() => null);
    expect(openModal({ querySelector } as never)).toBeNull();
    expect(querySelector).toHaveBeenCalledWith('[role="dialog"][aria-modal="true"]');
  });
});

describe("moveIntoModal", () => {
  const node = {} as Node;

  it("moves the menu into the open dialog", () => {
    const dialog = fakeDialog();
    expect(moveIntoModal(node, { querySelector: () => dialog } as never)).toBe(true);
    expect(dialog.appendChild).toHaveBeenCalledWith(node);
  });

  it("leaves it where it is without a dialog or when it is inside already", () => {
    expect(moveIntoModal(node, { querySelector: () => null } as never)).toBe(false);
    const dialog = fakeDialog(true);
    expect(moveIntoModal(node, { querySelector: () => dialog } as never)).toBe(false);
    expect(dialog.appendChild).not.toHaveBeenCalled();
  });
});

describe("inModal", () => {
  it("is the action that moves the menu into the dialog of the page", () => {
    const dialog = fakeDialog();
    vi.stubGlobal("document", { querySelector: () => dialog });
    const node = {} as HTMLElement;
    inModal(node);
    expect(dialog.appendChild).toHaveBeenCalledWith(node);
  });
});

describe("closesOnEscape", () => {
  it("closes on Escape when no menu is open", () => {
    expect(closesOnEscape({ key: "Escape" }, { menu: null })).toBe(true);
  });
  it("leaves the view alone while a menu is open: the menu takes the key", () => {
    expect(closesOnEscape({ key: "Escape" }, { menu: {} })).toBe(false);
  });
  it("ignores other keys", () => {
    expect(closesOnEscape({ key: "a" }, { menu: null })).toBe(false);
  });
});

describe("queueTarget and focusQueueSoon", () => {
  const button = (shown: boolean) => ({ offsetParent: shown ? {} : null, focus: vi.fn() });

  it("takes the first button that is shown (on a phone the back button, else close)", () => {
    const hidden = button(false);
    const shown = button(true);
    expect(queueTarget({ querySelectorAll: () => [hidden, shown] } as never)).toBe(shown);
  });

  it("focuses it", async () => {
    const shown = button(true);
    expect(await focusQueueSoon({ querySelectorAll: () => [shown] } as never)).toBe(true);
    expect(shown.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("says so when there is no queue", async () => {
    expect(await focusQueueSoon({ querySelectorAll: () => [] } as never, 2)).toBe(false);
  });

  it("waits for a queue whose code is still loading", async () => {
    const shown = button(true);
    let calls = 0;
    const doc = { querySelectorAll: () => (++calls < 3 ? [] : [shown]) };
    expect(await focusQueueSoon(doc as never)).toBe(true);
    expect(shown.focus).toHaveBeenCalledWith({ preventScroll: true });
  });
});

describe("leaveDialog", () => {
  const body = {} as Element;
  const opener = () => ({ isConnected: true, focus: vi.fn() }) as unknown as HTMLElement & { focus: ReturnType<typeof vi.fn> };

  it("gives the focus back to the opener and closes a menu it held", () => {
    const o = opener();
    const ui = { menu: {} as unknown };
    expect(leaveDialog(o, { activeElement: body, body } as never, ui)).toBe(true);
    expect(o.focus).toHaveBeenCalled();
    expect(ui.menu).toBeNull();
  });

  it("does so when the focused element is gone, too", () => {
    const o = opener();
    expect(leaveDialog(o, { activeElement: { isConnected: false }, body } as never, { menu: null })).toBe(true);
    expect(o.focus).toHaveBeenCalled();
  });

  it("leaves the focus where it was put on purpose (into the queue)", () => {
    const o = opener();
    expect(leaveDialog(o, { activeElement: { isConnected: true }, body } as never, { menu: null })).toBe(false);
    expect(o.focus).not.toHaveBeenCalled();
  });

  it("does nothing without an opener that is still there", () => {
    expect(leaveDialog(null, { activeElement: body, body } as never, { menu: null })).toBe(false);
    const gone = { isConnected: false, focus: vi.fn() } as unknown as HTMLElement;
    expect(leaveDialog(gone, { activeElement: null, body } as never, { menu: null })).toBe(false);
  });
});
