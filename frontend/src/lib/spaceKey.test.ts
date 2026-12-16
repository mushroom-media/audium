import { describe, expect, it } from "vitest";
import { spaceBelongsToControl, usesSpace } from "./spaceKey";

// vitest runs in node: a minimal stand-in for the parts of an element that usesSpace reads.
const el = (tagName: string, role?: string, isContentEditable = false) =>
  ({ tagName, isContentEditable, getAttribute: (n: string) => (n === "role" ? (role ?? null) : null) }) as unknown as HTMLElement;

describe("usesSpace", () => {
  it.each(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"])("is true for <%s>", (tag) => {
    expect(usesSpace(el(tag))).toBe(true);
  });

  it("is true for editable content", () => {
    expect(usesSpace(el("DIV", undefined, true))).toBe(true);
  });

  it.each(["button", "checkbox", "switch", "radio", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option"])(
    "is true for role=%s on any element",
    (role) => {
      expect(usesSpace(el("DIV", role))).toBe(true);
      expect(usesSpace(el("A", role))).toBe(true);
    },
  );

  it("is false for the page, links and other elements, so Space stays play/pause", () => {
    expect(usesSpace(el("BODY"))).toBe(false);
    expect(usesSpace(el("A"))).toBe(false);
    expect(usesSpace(el("DIV", "slider"))).toBe(false);
    expect(usesSpace(el("DIV", "dialog"))).toBe(false);
  });
});

describe("spaceBelongsToControl", () => {
  it("is true for Space on a button", () => {
    expect(spaceBelongsToControl({ key: " ", target: el("BUTTON") as unknown as EventTarget })).toBe(true);
  });

  it("is false for Space on the page or without a target", () => {
    expect(spaceBelongsToControl({ key: " ", target: el("BODY") as unknown as EventTarget })).toBe(false);
    expect(spaceBelongsToControl({ key: " ", target: null })).toBe(false);
  });

  it("is false for other keys, even on a button", () => {
    expect(spaceBelongsToControl({ key: "Enter", target: el("BUTTON") as unknown as EventTarget })).toBe(false);
  });
});
