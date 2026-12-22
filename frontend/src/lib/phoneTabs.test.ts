import { describe, expect, it } from "vitest";
import { discoverActive, searchBack, tabsFor } from "./phoneTabs";

const nav = [
  { name: "home", path: "/", label: "Start" },
  { name: "search", path: "/search", label: "Suche" },
  { name: "library", path: "/library", label: "Bibliothek" },
  { name: "discover", path: "/discover", label: "Entdecken" },
  { name: "profile", path: "/profile", label: "Profil" },
];
const names = (tabs: { name: string }[]) => tabs.map((t) => t.name);

describe("tabsFor", () => {
  it("makes search and Entdecken one tab named Suche in the second place", () => {
    const tabs = tabsFor(nav, true);
    expect(names(tabs)).toEqual(["home", "discover", "library", "profile"]);
    expect(tabs[1]).toMatchObject({ label: "Suche", path: "/discover" });
  });
  it("keeps the search tab when there is no Entdecken", () => {
    const own = nav.filter((n) => n.name !== "discover");
    expect(names(tabsFor(own, true))).toEqual(names(own));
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
