// The column head and the rows lie on the same grid: what trackColumns.ts says is what
// TrackRow's stylesheet says.
import { describe, expect, it } from "vitest";
import row from "./components/TrackRow.svelte?raw";
import menu from "./components/ContextMenu.svelte?raw";
import { TRACK_COLUMNS, TRACK_COLUMNS_NO_ALBUM, TRACK_GAP, TRACK_PAD_LEFT, TRACK_PAD_RIGHT } from "./trackColumns";

const rule = (selector: string) => {
  const m = row.match(new RegExp(`\n  ${selector.replace(/\./g, "\\.")} \\{([^}]*)\\}`));
  expect(m, selector).not.toBeNull();
  return Object.fromEntries(
    m![1]
      .split(";")
      .map((d) => d.split(":").map((s) => s.trim()))
      .filter((d) => d[0]),
  );
};

describe("track columns", () => {
  it("match the rows", () => {
    const base = rule(".row");
    expect(base["grid-template-columns"]).toBe(TRACK_COLUMNS);
    expect(base.gap).toBe(TRACK_GAP);
    expect(base.padding).toBe(`0 ${TRACK_PAD_RIGHT}px 0 ${TRACK_PAD_LEFT}px`);
    expect(rule(".row.no-album")["grid-template-columns"]).toBe(TRACK_COLUMNS_NO_ALBUM);
  });

  it("have the downloaded column in every layout, desktop and phone", () => {
    const templates = [...row.matchAll(/grid-template-columns: ([^;]+);/g)].map((m) => m[1]);
    expect(templates.length).toBe(6);
    for (const t of templates) expect(t.match(/var\(--dl,\)/g), t).toHaveLength(1);
    // Right before the duration on the desktop (56px auto at the end) …
    for (const t of templates.slice(0, 3)) expect(t).toMatch(/var\(--dl,\) 56px auto$/);
    // … and before the buttons on phones, where the duration is hidden.
    for (const t of templates.slice(3)) expect(t).toMatch(/var\(--dl,\) (auto|72px)$/);
  });
});

describe("track row", () => {
  const title = row.match(/<div class="title">([\s\S]*?)<\/div>/)![1].trim();

  it("puts the 'picked automatically' star after the title", () => {
    expect(title.startsWith("{track.title}")).toBe(true);
    expect(title).toContain('name="spark"');
  });

  it("shows 'downloaded' in its own column, not in the title", () => {
    expect(title).not.toContain("download");
    expect(row).toMatch(/\{#if downloadColumn\}[\s\S]*<DownloadIcon phase="done"[\s\S]*<div class="dur">/);
  });

  it("shows the same symbol as the header, before the artist on a phone", () => {
    expect(row).toMatch(/\{#if downloadBeforeArtist\}[\s\S]*<DownloadIcon phase="done"[\s\S]*<ArtistLinks/);
    expect(row).not.toContain('name="download"');
  });
});

describe("context menu", () => {
  it("styles the entries of child components (the download entry) like its own", () => {
    expect(menu).toContain('[role="menu"] :global(button) {');
    expect(menu).toContain(".sheet :global(button) {");
    expect(menu).not.toMatch(/\n {2}button \{/);
  });
});
