// The artist page shows the artist's genres under its numbers, as it was kept for the history entry.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });

const { kept } = vi.hoisted(() => ({ kept: new Map<string, unknown>() }));

vi.mock("../lib/router.svelte", () => ({
  router: { route: { name: "artist", query: new URLSearchParams() } },
  recallEntry: (id: string) => kept.get(id),
  rememberEntry: (id: string, value: unknown) => kept.set(id, value),
  href: (path: string) => path,
  navigate: () => {},
  recallScroll: () => 0,
  rememberScroll: () => {},
}));

const { default: Artist } = await import("./Artist.svelte");

const artist = { id: 7, name: "Band", album_count: 1, track_count: 3, cover: null };
const page = (extra: object) => {
  kept.set("artist:7", { artist: { ...artist, ...extra }, albums: [], appears: [] });
  return render(Artist, { props: { id: "7" } }).body;
};

beforeEach(() => kept.clear());

describe("artist page", () => {
  it("lists the genres, linking the one audium has a page for", () => {
    const body = page({
      genres: [
        { name: "Indie Rock", votes: 12, auto_id: 4 },
        { name: "Post-Punk", votes: 5, auto_id: null },
      ],
    });
    expect(body).toContain('href="/discover/4"');
    expect(body).toContain("Post-Punk");
  });

  it("has no genre list for an artist without genres or from a source that gives none", () => {
    expect(page({ genres: [] })).not.toContain('class="genres');
    expect(page({})).not.toContain('class="genres');
  });
});
