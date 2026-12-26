// The artist page shows the artist's genres and country under its numbers, as it was kept for the history entry.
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
const song = (id: number) => ({
  id,
  title: `Hit ${id}`,
  artist_id: 7,
  artist_name: "Band",
  artists: [{ id: 7, name: "Band" }],
  album_id: 1,
  album_title: "Album",
  duration_ms: 180000,
  track_no: id,
  disc_no: 1,
  cover: null,
});
const page = (extra: object, top: object[] = []) => {
  kept.set("artist:7", { artist: { ...artist, ...extra }, albums: [], appears: [], top });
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

  it("tells where the artist comes from, in the language", () => {
    expect(page({ country: "DE", country_source: "musicbrainz" })).toContain("aus Deutschland");
    expect(page({ country: null })).not.toContain("aus ");
    expect(page({})).not.toContain("aus ");
  });

  it("has a button for the menu with the artist's info, also for an artist without tracks", () => {
    const body = page({});
    expect(body).toContain('aria-label="Mehr zu Band"');
    expect(body).toContain('aria-haspopup="menu"');
    expect(page({ track_count: 0 })).toContain('aria-label="Mehr zu Band"');
    expect(page({ track_count: 0 })).not.toContain("Alle abspielen");
  });

  it("has no genre list for an artist without genres or from a source that gives none", () => {
    expect(page({ genres: [] })).not.toContain('class="genres');
    expect(page({})).not.toContain('class="genres');
  });

  it("shows the most played tracks above the albums, five at first", () => {
    const body = page({}, [1, 2, 3, 4, 5, 6, 7].map(song));
    expect(body).toContain("Beliebte Titel");
    expect(body).toContain("Hit 5");
    expect(body).not.toContain("Hit 6");
    expect(body).toContain("Mehr anzeigen");
  });

  it("has no section below three tracks, and no extra button for up to five", () => {
    const five = page({}, [1, 2, 3, 4, 5].map(song));
    expect(five).toContain("Hit 5");
    expect(five).not.toContain("Mehr anzeigen");
    expect(page({})).not.toContain("Beliebte Titel");
    expect(page({}, [1, 2].map(song))).not.toContain("Beliebte Titel");
    expect(page({}, [1, 2, 3].map(song))).toContain("Beliebte Titel");
  });
});
