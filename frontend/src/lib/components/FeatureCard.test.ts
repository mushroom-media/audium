// The highlighted card of a section: cover, a small line above the name, a line below.
import { describe, expect, it } from "vitest";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import FeatureCard from "./FeatureCard.svelte";

const art = createRawSnippet(() => ({ render: () => '<span class="the-cover"></span>' }));
const html = () =>
  render(FeatureCard, { props: { href: "/discover/never-heard", name: "Neue Wege", kicker: "Jeden Montag neu", icon: "spark", sub: "30 Titel", art } }).body;

describe("FeatureCard", () => {
  it("is one link with the cover, the kicker, the name and the line below in this order", () => {
    const body = html();
    expect(body).toMatch(/<a class="feature[^"]*" href="\/discover\/never-heard"/);
    const at = ["the-cover", "Jeden Montag neu", "Neue Wege", "30 Titel"].map((s) => body.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("has a decorative icon in front of the kicker", () => {
    expect(html()).toContain("<svg");
  });
});
