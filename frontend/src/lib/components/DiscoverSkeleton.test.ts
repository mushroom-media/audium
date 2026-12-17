// The placeholders of the Entdecken pages: the start page shows all of its sections, the overview
// pages one grid of cards, "Alle Genres" only tiles. All of them are hidden from screen readers.
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import DiscoverSkeleton from "./DiscoverSkeleton.svelte";

const html = (props = {}) => render(DiscoverSkeleton, { props }).body;
const count = (body: string, what: string) => body.split(what).length - 1;

describe("DiscoverSkeleton", () => {
  it("is busy and hidden from screen readers", () => {
    const body = html();
    expect(body).toContain('aria-busy="true"');
    expect(body).toContain('aria-hidden="true"');
  });

  it("is one grid of cards for an overview page", () => {
    const body = html();
    expect(count(body, 'class="grid ')).toBe(1);
    expect(body).not.toContain("weekly");
    expect(body).not.toContain('class="tiles ');
  });

  it("is the weekly card, tiles and two sections of cards for the start page", () => {
    const body = html({ full: true });
    expect(body).toContain("weekly");
    expect(body).toContain('class="tiles ');
    expect(count(body, 'class="grid ')).toBe(2);
  });

  it("is only tiles for Alle Genres", () => {
    const body = html({ tiles: true });
    expect(body).toContain('class="tiles ');
    expect(body).not.toContain('class="grid ');
  });
});
