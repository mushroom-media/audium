// The base of every cover card: a link with the cover, a title and a line below, in this order.
import { describe, expect, it } from "vitest";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import Card from "./Card.svelte";

const art = createRawSnippet(() => ({ render: () => '<span class="the-cover"></span>' }));
const extra = createRawSnippet(() => ({ render: () => '<button class="the-action">Ausblenden</button>' }));
const html = (props: Record<string, unknown> = {}) => render(Card, { props: { href: "/discover/1", title: "Mix", sub: "12 Titel", art, ...props } }).body;

describe("Card", () => {
  it("is one link to its page with the cover, the title and the line below in this order", () => {
    const body = html();
    expect(body).toMatch(/<a class="card[^"]*" href="\/discover\/1"/);
    const at = ["the-cover", "Mix", "12 Titel"].map((s) => body.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("shows more (buttons) below only when it is given", () => {
    expect(html()).not.toContain("the-action");
    const body = html({ children: extra });
    expect(body.indexOf("the-action")).toBeGreaterThan(body.indexOf("12 Titel"));
  });
});
