// The button row of every list page is one template: play, shuffle, the heart, download, and the
// "…" menu always last. These tests pin the order and the pages that must use it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const { default: HeaderActions } = await import("./HeaderActions.svelte");
const { default: SaveHeart } = await import("./SaveHeart.svelte");
const { player } = await import("../player.svelte");
const { setLanguage } = await import("../i18n.svelte");

const heart = createRawSnippet(() => ({ render: () => '<button class="the-heart">♥</button>' }));
const noop = () => {};
const html = (props: Record<string, unknown> = {}) =>
  render(HeaderActions, { props: { ref: "playlist:1", title: "Mix", play: noop, openMenu: noop, ...props } }).body;

afterEach(() => {
  setLanguage("de");
  player.shufflePref = false;
});

const shuffleButton = (body: string) => body.match(/<button[^>]*aria-label="Zufällig abspielen"[^>]*>/)?.[0] ?? "";

describe("HeaderActions", () => {
  it("puts play, shuffle, heart and the menu in this order, the menu last", () => {
    const body = html({ shuffle: noop, heart });
    const at = ["Abspielen", "Zufällig abspielen", "the-heart", "Mehr zu Mix"].map((s) => body.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    const last = body.slice(body.lastIndexOf("<button"));
    expect(last).toContain("Mehr zu Mix");
  });

  it("has no shuffle button where the page gives none (radio)", () => {
    const body = html();
    expect(body).not.toContain("Zufällig abspielen");
    expect(body).toContain("Mehr zu Mix");
  });

  it("has no heart where the page has none", () => {
    expect(html({ shuffle: noop })).not.toContain("the-heart");
  });

  it("names the menu button after the list, in English too", () => {
    setLanguage("en");
    expect(html({ title: "Rock" })).toContain("More for Rock");
  });

  it("disables play and shuffle for an empty list, but not the menu", () => {
    const body = html({ shuffle: noop, disabled: true });
    expect(body.match(/<button[^>]*disabled/g)?.length).toBe(2);
  });

  it("can disable the menu when there is nothing in it", () => {
    expect(html({ menuDisabled: true })).toMatch(/aria-haspopup="menu"[^>]*disabled|disabled[^>]*aria-haspopup="menu"/);
  });
});

describe("SaveHeart", () => {
  const heartHtml = (saved: boolean) => render(SaveHeart, { props: { saved, toggle: noop } }).body;

  it("is a toggle that says whether the list is saved", () => {
    expect(heartHtml(false)).toContain('aria-pressed="false"');
    expect(heartHtml(true)).toContain('aria-pressed="true"');
  });

  it("is filled when saved", () => {
    expect(heartHtml(true)).toContain('fill="currentColor"');
    expect(heartHtml(false)).toContain('fill="none"');
  });
});

describe("shuffle button of a list that does not play", () => {
  it("shows the remembered setting", () => {
    expect(shuffleButton(html({ shuffle: noop }))).toContain('aria-pressed="false"');
    player.shufflePref = true;
    const button = shuffleButton(html({ shuffle: noop }));
    expect(button).toContain('aria-pressed="true"');
    expect(button).toContain("on");
  });

  it("stays off on an album, which always starts in order", () => {
    player.shufflePref = true;
    expect(shuffleButton(html({ shuffle: noop, shuffleFollowsPref: false }))).toContain('aria-pressed="false"');
  });
});

describe("list pages use the template", () => {
  const sources = import.meta.glob("../../routes/*.svelte", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const pages = ["Album", "Playlist", "AutoPlaylist", "Favorites", "NeverHeard", "Radio", "Similar"];
  it.each(pages)("%s has no play or shuffle button of its own", (page) => {
    const source = sources[`../../routes/${page}.svelte`];
    expect(source).toContain("<HeaderActions");
    expect(source).not.toContain("PlayToggle");
    expect(source).not.toContain("ShuffleToggle");
  });
});
