import { describe, expect, it } from "vitest";
import { discoverActive, searchBack, tabsFor } from "./phoneTabs";

const nav = [{ name: "home" }, { name: "search" }, { name: "library" }, { name: "discover" }, { name: "profile" }];
const names = (tabs: { name: string }[]) => tabs.map((t) => t.name);

describe("tabsFor", () => {
  it("drops the search tab when it is one with Entdecken", () => {
    expect(names(tabsFor(nav, true))).toEqual(["home", "library", "discover", "profile"]);
  });
  it("keeps every tab otherwise (wide windows, the device's own music)", () => {
    expect(names(tabsFor(nav, false))).toEqual(names(nav));
    expect(tabsFor(nav, false)).not.toBe(nav);
  });
});

describe("discoverActive", () => {
  it("is active on the pages of Entdecken", () => {
    for (const r of ["auto", "genres", "neverHeard", "discoverBrowse"]) expect(discoverActive(r, false)).toBe(true);
  });
  it("counts the search only when it is part of Entdecken", () => {
    expect(discoverActive("search", true)).toBe(true);
    expect(discoverActive("search", false)).toBe(false);
    expect(discoverActive("library", true)).toBe(false);
  });
});

describe("searchBack", () => {
  it("leads from the search back to Entdecken when they are one", () => {
    expect(searchBack("search", true)).toBe("/discover");
  });
  it("has no arrow otherwise", () => {
    expect(searchBack("search", false)).toBeUndefined();
    expect(searchBack("album", true)).toBeUndefined();
  });
});
