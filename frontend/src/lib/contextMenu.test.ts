import { describe, expect, it } from "vitest";
import { keepNativeMenu, menuAnchor, moveFocus, openedByKeyboard, placeMenu } from "./contextMenu";

const rect = { left: 100, top: 200, right: 700, bottom: 240 };
const viewport = { width: 1440, height: 900 };
const size = { width: 260, height: 300 };

describe("menuAnchor", () => {
  it("opens a right-click menu where the mouse is, not at the clicked row's edge", () => {
    const a = menuAnchor({ type: "contextmenu", clientX: 320, clientY: 215, pointerType: "mouse" }, rect);
    expect(placeMenu(a, size, viewport)).toEqual({ left: 320, top: 215 });
  });

  it("opens the menu of the … button below the button, right-aligned", () => {
    const a = menuAnchor({ type: "click", clientX: 690, clientY: 220 }, rect);
    expect(placeMenu(a, size, viewport)).toEqual({ left: 700 - 260, top: 244 });
  });

  it("opens a menu from the context menu key at the element (no mouse position)", () => {
    const a = menuAnchor({ type: "contextmenu", clientX: 0, clientY: 0, pointerType: "" }, rect);
    expect(placeMenu(a, size, viewport)).toEqual({ left: 700 - 260, top: 244 });
  });

  it("uses the mouse position when there is no element", () => {
    const a = menuAnchor({ type: "click", clientX: 50, clientY: 60 }, null);
    expect(placeMenu(a, size, viewport)).toEqual({ left: 50, top: 60 });
  });
});

describe("openedByKeyboard", () => {
  it("knows the context menu key and Shift+F10", () => {
    expect(openedByKeyboard({ type: "contextmenu", clientX: 0, clientY: 0, pointerType: "", detail: 0 })).toBe(true);
    expect(openedByKeyboard({ type: "contextmenu", clientX: 0, clientY: 0, detail: 0 })).toBe(true);
  });

  it("knows Enter or Space on the … button (a click without a mouse)", () => {
    expect(openedByKeyboard({ type: "click", clientX: 0, clientY: 0, detail: 0 })).toBe(true);
  });

  it("knows a right-click and a click with the mouse", () => {
    expect(openedByKeyboard({ type: "contextmenu", clientX: 320, clientY: 215, pointerType: "mouse", detail: 0 })).toBe(false);
    expect(openedByKeyboard({ type: "contextmenu", clientX: 320, clientY: 215, detail: 0 })).toBe(false); // Safari
    expect(openedByKeyboard({ type: "click", clientX: 690, clientY: 220, detail: 1 })).toBe(false);
  });
});

describe("placeMenu", () => {
  it("opens to the left of the mouse near the right edge", () => {
    const a = menuAnchor({ type: "contextmenu", clientX: 1400, clientY: 100, pointerType: "mouse" }, rect);
    expect(placeMenu(a, size, viewport).left).toBe(1400 - 260);
  });

  it("opens above the mouse near the bottom edge", () => {
    const a = menuAnchor({ type: "contextmenu", clientX: 300, clientY: 850, pointerType: "mouse" }, rect);
    expect(placeMenu(a, size, viewport).top).toBe(850 - 300);
  });

  it("opens above the button when there is no room below it", () => {
    const low = { left: 100, top: 800, right: 700, bottom: 840 };
    const a = menuAnchor({ type: "click", clientX: 690, clientY: 820 }, low);
    expect(placeMenu(a, size, viewport).top).toBe(800 - 4 - 300);
  });

  it("stays on screen when it fits on no side", () => {
    const a = menuAnchor({ type: "contextmenu", clientX: 200, clientY: 200, pointerType: "mouse" }, rect);
    const p = placeMenu(a, { width: 260, height: 600 }, { width: 400, height: 500 });
    expect(p).toEqual({ left: 400 - 260 - 8, top: 8 });
  });
});

describe("keepNativeMenu", () => {
  /** A click target inside `field` (what closest() finds), or inside nothing editable. */
  const inside = (field: { tagName: string; type?: string } | null) => ({ closest: () => field });

  it("keeps the browser menu in text fields, for copy and paste", () => {
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "text" }), "")).toBe(true);
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "search" }), "")).toBe(true);
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "password" }), "")).toBe(true);
    expect(keepNativeMenu(inside({ tagName: "TEXTAREA" }), "")).toBe(true);
    expect(keepNativeMenu(inside({ tagName: "DIV" }), "")).toBe(true); // contenteditable
  });

  it("replaces the browser menu on sliders, checkboxes and other inputs without text", () => {
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "range" }), "")).toBe(false);
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "checkbox" }), "")).toBe(false);
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "radio" }), "")).toBe(false);
    expect(keepNativeMenu(inside({ tagName: "INPUT", type: "file" }), "")).toBe(false);
  });

  it("keeps the browser menu while text is selected", () => {
    expect(keepNativeMenu(inside(null), "Some lyrics")).toBe(true);
  });

  it("replaces the browser menu everywhere else", () => {
    expect(keepNativeMenu(inside(null), "")).toBe(false);
    expect(keepNativeMenu(inside(null), "   ")).toBe(false);
    expect(keepNativeMenu(null, "")).toBe(false);
  });
});

describe("moveFocus", () => {
  it("moves down and up and wraps around", () => {
    expect(moveFocus("ArrowDown", 0, 4)).toBe(1);
    expect(moveFocus("ArrowDown", 3, 4)).toBe(0);
    expect(moveFocus("ArrowUp", 0, 4)).toBe(3);
    expect(moveFocus("ArrowUp", 2, 4)).toBe(1);
  });

  it("jumps to the first and last item", () => {
    expect(moveFocus("Home", 2, 4)).toBe(0);
    expect(moveFocus("End", 0, 4)).toBe(3);
  });

  it("starts at the first or last item when none has focus", () => {
    expect(moveFocus("ArrowDown", -1, 4)).toBe(0);
    expect(moveFocus("ArrowUp", -1, 4)).toBe(3);
  });

  it("ignores other keys and empty menus", () => {
    expect(moveFocus("a", 1, 4)).toBeNull();
    expect(moveFocus("ArrowDown", 0, 0)).toBeNull();
  });
});
