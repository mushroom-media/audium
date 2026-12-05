// The column head and the rows lie on the same grid: what trackColumns.ts says is what
// TrackRow's stylesheet says.
import { describe, expect, it } from "vitest";
import row from "./components/TrackRow.svelte?raw";
import { TRACK_COLUMNS, TRACK_COLUMNS_NO_ALBUM, TRACK_GAP, TRACK_PAD_LEFT, TRACK_PAD_RIGHT } from "./trackColumns";

const rule = (selector: string) => {
  const m = row.match(new RegExp(`\n  ${selector.replace(/\./g, "\.")} \{([^}]*)\}`));
  expect(m, selector).not.toBeNull();
  return Object.fromEntries(m![1].split(";").map((d) => d.split(":").map((s) => s.trim())).filter((d) => d[0]));
};

describe("track columns", () => {
  it("match the rows", () => {
    const base = rule(".row");
    expect(base["grid-template-columns"]).toBe(TRACK_COLUMNS);
    expect(base.gap).toBe(TRACK_GAP);
    expect(base.padding).toBe(`0 ${TRACK_PAD_RIGHT}px 0 ${TRACK_PAD_LEFT}px`);
    expect(rule(".row.no-album")["grid-template-columns"]).toBe(TRACK_COLUMNS_NO_ALBUM);
  });
});
