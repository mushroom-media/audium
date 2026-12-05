import { describe, expect, it } from "vitest";
import { backSteps, pageOf, trailFor, type TrailStep } from "./backTrail";

/** Opens `pages` one after the other from depth 0; returns each entry's trail. */
function walk(pages: string[]): { page: string; depth: number; trail: TrailStep[] }[] {
  const entries = [{ page: pages[0], depth: 0, trail: [] as TrailStep[] }];
  for (const page of pages.slice(1)) {
    const prev = entries.at(-1)!;
    entries.push({ page, depth: prev.depth + 1, trail: trailFor(prev.trail, prev.page, prev.depth, page) });
  }
  return entries;
}

/** Where "back" leads, again and again, from the last entry. */
function backs(pages: string[]): string[] {
  const entries = walk(pages);
  const out: string[] = [];
  let at = entries.at(-1)!;
  for (;;) {
    const n = backSteps(at.trail, at.depth);
    if (!n) return out;
    at = entries.find((e) => e.depth === at.depth - n)!;
    out.push(at.page);
  }
}

describe("back without detours", () => {
  it("skips the detour when a page on the way back is opened again", () => {
    expect(backs(["/playlists/1", "/artists/5", "/albums/10", "/artists/5", "/albums/11"])).toEqual(["/artists/5", "/playlists/1"]);
  });

  it("cuts nothing on a way through other pages", () => {
    expect(backs(["/playlists/1", "/artists/5", "/albums/10", "/artists/6", "/albums/11"])).toEqual([
      "/artists/6",
      "/albums/10",
      "/artists/5",
      "/playlists/1",
    ]);
  });

  it("from the page opened again, back leads to what was before its first visit", () => {
    const entries = walk(["/playlists/1", "/artists/5", "/albums/10", "/artists/5"]);
    const last = entries.at(-1)!;
    expect(backSteps(last.trail, last.depth)).toBe(3);
  });

  it("has no way back on the first page", () => {
    expect(backSteps([], 0)).toBe(0);
  });

  it("counts another filter of a page as the same page", () => {
    expect(pageOf("/library?tab=albums")).toBe("/library");
    expect(pageOf("/artists/5/")).toBe("/artists/5");
    expect(pageOf("/")).toBe("/");
    expect(backs(["/library?tab=tracks", "/albums/3", "/library?tab=albums", "/albums/4"].map(pageOf))).toEqual(["/library"]);
  });
});
