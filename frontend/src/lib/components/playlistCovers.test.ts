// The play button on playlist covers and the Rewind put forward (CardPlay, RewindCard, ...).
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const { default: CardPlay } = await import("./CardPlay.svelte");
const { default: RewindCard } = await import("./RewindCard.svelte");
const { default: RewindFeature } = await import("./RewindFeature.svelte");
const { default: AutoCard } = await import("./AutoCard.svelte");

const rewind = { id: 4, name: "Rewind 2026", kind: "rewind", role: "owner", cover: null, cover_preset: null, item_count: 50, owner: { id: 1 } };
const start = async () => {};

describe("CardPlay", () => {
  it("covers a small cover, or sits in the corner of a card", () => {
    const small = render(CardPlay, { props: { ref: "playlist:4", name: "Sommer", start, cover: true } }).body;
    expect(small).toContain("cover");
    expect(small).toContain('aria-label="Sommer abspielen"');
    expect(render(CardPlay, { props: { ref: "playlist:4", name: "Sommer", start } }).body).not.toMatch(/class="play[^"]* cover/);
  });
});

describe("the Rewind put forward", () => {
  it("has a block on the start page with play", () => {
    const html = render(RewindFeature, { props: { playlists: [{ ...rewind, created_at: Date.now() }] as never } }).body;
    expect(html).toContain("Rewind 2026");
    expect(html).toContain("Dein Rückblick");
    expect(html).toContain("50 Titel");
    expect(html).toContain("Abspielen");
  });

  it("stands as a card among the seasonal playlists", () => {
    const html = render(RewindCard, { props: { playlist: rewind as never } }).body;
    expect(html).toContain("/playlists/4");
    expect(html).toContain("Rewind 2026");
  });
});

describe("a card of audium's playlists", () => {
  it("has no play button until it is pointed at", () => {
    const playlist = { id: 9, name: "Zuhause", origin: "lists", cover: null, track_count: 30 };
    const html = render(AutoCard, { props: { playlist: playlist as never } }).body;
    expect(html).toContain("Zuhause");
    expect(html).not.toContain("<button");
  });
});
