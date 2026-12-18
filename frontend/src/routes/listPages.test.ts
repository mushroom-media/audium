// Every list page (playlist, mix, favorites, radio, album, ...) has the same buttons under its title:
// play, shuffle, the "…" menu last (HeaderActions.svelte). The pages render here with what they would
// have kept from an earlier visit, so their markup runs without a server.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", {
  location: { pathname: "/", search: "", href: "http://localhost/" },
  addEventListener: () => {},
  matchMedia: () => ({ matches: false }),
});
vi.stubGlobal("history", { state: null, pushState: () => {}, replaceState: () => {} });

const { rememberEntry } = await import("../lib/router.svelte");
const { mine } = await import("../lib/mine.svelte");

const track = {
  id: 1,
  title: "Song",
  artist: "Band",
  artist_id: 2,
  album: "Album",
  album_id: 3,
  track_no: 1,
  disc_no: 1,
  year: 2000,
  duration_ms: 1000,
  codec: "flac",
  bitrate: null,
  cover: null,
};
const playlist = {
  id: 7,
  name: "Mine",
  description: null,
  visibility: "private",
  kind: "playlist",
  rule: null,
  fill_rule: null,
  owner: { id: 1, display_name: "Me", username: "me" },
  role: "owner",
  version: 1,
  item_count: 1,
  duration_ms: 1000,
  cover: null,
  cover_preset: null,
  cover_source: "auto",
  created_at: 0,
  updated_at: 0,
};
const auto = {
  id: 9,
  key: "mix:9",
  generator: "tag",
  origin: "tags",
  detected_tracks: null,
  name: "Rock Mix",
  description: null,
  track_count: 1,
  duration_ms: 1000,
  cover: null,
  generated_at: 0,
  rule: null,
};

/** The buttons of the first button row in the page's html: their order is what these tests check. */
function labels(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*>/g)].map((m) => /aria-label="([^"]*)"/.exec(m[0])?.[1] ?? "").filter(Boolean);
}
const menuIsLast = (html: string, name: string) => {
  const all = labels(html);
  const i = all.findIndex((l) => l.startsWith("Mehr zu"));
  expect(all[i]).toBe(`Mehr zu ${name}`);
  return all.slice(0, i);
};

const pages = {
  Album: () => import("./Album.svelte"),
  Artist: () => import("./Artist.svelte"),
  AutoPlaylist: () => import("./AutoPlaylist.svelte"),
  Favorites: () => import("./Favorites.svelte"),
  NeverHeard: () => import("./NeverHeard.svelte"),
  Playlist: () => import("./Playlist.svelte"),
  Playlists: () => import("./Playlists.svelte"),
  Radio: () => import("./Radio.svelte"),
  Similar: () => import("./Similar.svelte"),
};

async function page(name: keyof typeof pages, props: Record<string, unknown> = {}) {
  const { default: component } = await pages[name]();
  return render(component, { props: props as never }).body;
}

describe("list pages", () => {
  it("album: play, shuffle, heart, menu; Radio is in the menu", async () => {
    rememberEntry("album:3", {
      id: 3,
      title: "Album",
      artist: "Band",
      artist_id: 2,
      year: 2000,
      track_count: 1,
      duration_ms: 1000,
      cover: null,
      cover_color: null,
      tracks: [track],
      discs: [],
    });
    const html = await page("Album", { id: "3" });
    const before = menuIsLast(html, "Album");
    expect(before).toContain("Zufällig abspielen");
    expect(html).not.toContain(">Radio<");
  });

  it("playlist", async () => {
    rememberEntry("playlist:7", playlist);
    const html = await page("Playlist", { id: "7" });
    expect(menuIsLast(html, "Mine")).toContain("Zufällig abspielen");
  });

  it("mix: the heart that saves it sits before the menu", async () => {
    rememberEntry("auto:9", { auto, items: [{ reason: null, track }] });
    const html = await page("AutoPlaylist", { id: "9" });
    const before = menuIsLast(html, "Rock Mix");
    expect(before).toContain("Zufällig abspielen");
    expect(before.at(-1)).toBe("In deiner Bibliothek speichern");
  });

  it("favorites", async () => {
    mine.favoriteTracks = new Set([1]);
    const html = await page("Favorites");
    expect(labels(html)).toContain("Mehr zu Lieblingssongs");
  });

  it("never heard", async () => {
    rememberEntry("never-heard", { theme: null, name: "Noch nie gehört", description: "", cover: null, week_start: 0, next_at: 0, tracks: [track] });
    const html = await page("NeverHeard");
    expect(menuIsLast(html, "Noch nie gehört")).toContain("Zufällig abspielen");
  });

  it("radio has play and the menu, no shuffle or remix button", async () => {
    rememberEntry("radio:album:3", { seed: { name: "Album", by: "Band", cover: null }, tracks: [track], followLive: true });
    const html = await page("Radio", { kind: "album", id: "3" });
    const before = menuIsLast(html, "Album");
    expect(before).not.toContain("Zufällig abspielen");
    expect(html).not.toContain("Neu mischen");
  });

  it("similar", async () => {
    rememberEntry("similar:1", { seed: track, tracks: [track] });
    const html = await page("Similar", { id: "1" });
    expect(menuIsLast(html, "Song")).toContain("Zufällig abspielen");
    expect(html).not.toContain("Zum Radio");
  });

  it("artist: the menu button is the last one", async () => {
    rememberEntry("artist:2", { artist: { id: 2, name: "Band", album_count: 1, track_count: 1, cover: null }, albums: [], appears: [] });
    const html = await page("Artist", { id: "2" });
    expect(menuIsLast(html, "Band")).toBeDefined();
  });
});

describe("all playlists", () => {
  it("lists favorites, own playlists and saved mixes", async () => {
    mine.playlists = [playlist] as never;
    mine.subscriptions = [{ kind: "subscription", key: "mix:9", auto_id: 9, available: true, name: "Rock Mix", cover: null, item_count: 1, duration_ms: 1000 }];
    mine.playlistsLoaded = true;
    const html = await page("Playlists");
    expect(html).toContain("Lieblingssongs");
    expect(html).toContain('href="/playlists/7"');
    expect(html).toContain('href="/discover/9"');
    expect(html).toContain("Mine");
    expect(html).toContain("Rock Mix");
  });

  it("says so when there are none", async () => {
    mine.playlists = [];
    mine.subscriptions = [];
    mine.playlistsLoaded = true;
    expect(await page("Playlists")).toContain("Noch keine Playlists.");
  });
});
