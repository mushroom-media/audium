// The one grid for cards and tiles: its columns come from `min`, the variants from classes.
import { describe, expect, it } from "vitest";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import CardGrid from "./CardGrid.svelte";

const cards = createRawSnippet(() => ({ render: () => '<a class="a-card">x</a>' }));
const html = (props: Record<string, unknown> = {}) => render(CardGrid, { props: { children: cards, ...props } }).body;
const grid = (body: string) => body.match(/<div[^>]*>/)![0];

describe("CardGrid", () => {
  it("holds the cards and sizes the columns by `min`", () => {
    const body = html({ min: 200, gap: 14 });
    expect(body).toContain("a-card");
    expect(grid(body)).toContain("--min:200px");
    expect(grid(body)).toContain("--gap:14px");
  });

  it("has the card defaults without props", () => {
    expect(grid(html())).toContain("--min:160px;--gap:20px;--phone-gap:14px");
  });

  it("says which variant it is", () => {
    expect(grid(html({ sideways: true }))).toContain("always");
    expect(grid(html({ sideways: "phone" }))).toContain("phone-row");
    const g = grid(html({ start: true, wide: true, room: true }));
    for (const c of ["start", "wide", "room"]) expect(g).toContain(c);
    expect(grid(html())).not.toMatch(/always|phone-row|start|wide|room/);
  });

  it("tells screen readers when it is still loading", () => {
    expect(grid(html({ busy: true }))).toContain('aria-busy="true"');
    expect(grid(html())).not.toContain("aria-busy");
  });
});
