// The pages with what is new on them: the Rewind on the start page and on Discover, saving one of
// audium's playlists from its head, and audium's own question instead of the browser's.
import { render } from "svelte/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, location: { href: "http://localhost/" } });

const entry = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("./router.svelte", async (original) => ({
  ...(await original<typeof import("./router.svelte")>()),
  recallEntry: (key: string) => entry.values[key],
}));

const { default: Home } = await import("../routes/Home.svelte");
const { default: Discover } = await import("../routes/Discover.svelte");
const { default: DiscoverBrowse } = await import("../routes/DiscoverBrowse.svelte");
const { default: Genres } = await import("../routes/Genres.svelte");
const { default: AutoPlaylist } = await import("../routes/AutoPlaylist.svelte");
const { default: Overlays } = await import("./components/Overlays.svelte");
const { rewindBlock, confirmModal } = await import("./dialogs.svelte");
const { mine } = await import("./mine.svelte");
const { session } = await import("./session.svelte");
const { player } = await import("./player.svelte");
const { answerConfirm, choiceDialog, confirmDialog, ui } = await import("./ui.svelte");

const playlist = (id: number, more: object = {}) => ({
  id,
  name: `Liste ${id}`,
  kind: "manual",
  role: "owner",
  owner: { id: 1, username: "a", display_name: "A" },
  item_count: 30,
  cover: null,
  cover_preset: null,
  created_at: 0,
  ...more,
});

beforeEach(() => {
  session.user = { id: 1, role: "user", display_name: "A", settings: {} } as unknown as typeof session.user;
  mine.playlists = [playlist(1), playlist(2, { name: "Rewind 2026", kind: "rewind", created_at: Date.now() })] as typeof mine.playlists;
  mine.playlistsLoaded = true;
  session.settings.audiobooks = "off"; // with audiobooks the page waits for their answer (homeBooks.ts), which a render does not give
  entry.values = {};
});

describe("the year's Rewind", () => {
  it("has its own block on the start page in its first week", async () => {
    await rewindBlock.load();
    entry.values = { "home:played": [], "home:radios": [], "home:recent": [] };
    const html = render(Home).body;
    expect(html).toContain("Dein Rückblick");
    mine.playlists = [playlist(1)] as typeof mine.playlists;
    expect(render(Home).body).not.toContain("Dein Rückblick");
    // Older than a week: it stays on Discover only.
    mine.playlists = [playlist(2, { name: "Rewind 2026", kind: "rewind", created_at: Date.now() - 8 * 24 * 3_600_000 })] as typeof mine.playlists;
    expect(render(Home).body).not.toContain("Dein Rückblick");
    mine.playlists = [playlist(1), playlist(2, { name: "Rewind 2026", kind: "rewind", created_at: Date.now() })] as typeof mine.playlists;
  });

  it("is among what fits now on Discover", () => {
    // The sections show once everything is in (until then: placeholders), here from what the page remembers.
    entry.values = {
      "discover:never-heard": { theme: null, tracks: [] },
      "discover:rediscover": [],
      "discover:genres": { families: [], others: [] },
      "discover:lists": [],
    };
    const html = render(Discover).body;
    expect(html).toContain("Gerade passend");
    expect(html).toContain("Rewind 2026");
  });

  it("shows all sections of Discover together once the answers are in", () => {
    const auto = (id: number, key: string, name: string, more: object = {}) => ({
      id,
      key,
      name,
      origin: "tags",
      generator: "tag",
      status: "published",
      track_count: 40,
      duration_ms: 1,
      cover: null,
      ...more,
    });
    const rock = auto(3, "genre:rock", "Rock");
    entry.values = {
      "discover:never-heard": { theme: { key: "genre:rock", kind: "genre", name: "Rock" }, name: "Diese Woche Rock", cover: null, tracks: [{}, {}] },
      "discover:rediscover": [{ type: "album", id: 1, name: "Altes Album", subtitle: "Band", cover: null, last_played: 0 }],
      "discover:genres": { families: [{ name: "Rock", playlist: rock, genres: [rock, auto(4, "genre:punk", "Punk")] }], others: [] },
      "discover:lists": [
        auto(5, "chart:hits", "Hits", { origin: "lists", generator: "chart" }),
        auto(6, "mix:calm", "Ruhig", { origin: "features", generator: "cluster" }),
      ],
    };
    const html = render(Discover).body;
    expect(html).not.toContain('aria-busy="true"');
    expect(html).toContain("Diese Woche Rock");
    expect(html).toContain("Altes Album");
    expect(html).toContain("Genres");
    expect(html).toContain("Alle Genres");
    expect(html).toContain("Hits");
  });

  it("orders Entdecken: Gerade passend, Für dich erstellt, then the overviews with at most six entries", () => {
    const auto = (id: number, key: string, name: string, more: object = {}) => ({
      id,
      key,
      name,
      origin: "lists",
      generator: "chart",
      status: "published",
      track_count: 40,
      duration_ms: 1,
      cover: null,
      ...more,
    });
    const charts = Array.from({ length: 7 }, (_, i) => auto(10 + i, `chart:grammy-${i}`, `Preis ${i}`));
    const countries = ["de", "se", "fr", "it", "es", "nl", "no"].map((c, i) =>
      auto(30 + i, `country:${c}`, `Land ${c}`, { generator: "country", origin: "tags" }),
    );
    entry.values = {
      "discover:never-heard": { theme: { key: "genre:rock", kind: "genre", name: "Rock" }, name: "Diese Woche Rock", cover: null, tracks: [{}] },
      "discover:rediscover": [],
      "discover:genres": { families: [], others: [] },
      "discover:lists": [auto(1, "chart:xmas", "Weihnachtslied", { in_season: true }), ...charts, ...countries],
    };
    const html = render(Discover).body;
    expect(html.indexOf("Gerade passend")).toBeGreaterThan(-1);
    expect(html.indexOf("Gerade passend")).toBeLessThan(html.indexOf("Für dich erstellt"));
    expect(html.indexOf("Für dich erstellt")).toBeLessThan(html.indexOf("Charts"));
    expect(html).toMatch(/<h2[^>]*>Für dich erstellt<\/h2>/);
    expect(html).not.toContain("Diese Woche</h2>");
    // Seven charts: six shown, a link to the rest.
    expect(html).toContain("Preis 5");
    expect(html).not.toContain("Preis 6");
    expect(html).toContain("Alle anzeigen (7)");
    expect(html).toContain("/discover/group/charts");
  });

  it("shows no Alle anzeigen link for six entries or fewer", () => {
    const auto = (id: number) => ({
      id,
      key: `chart:grammy-${id}`,
      name: `Preis ${id}`,
      origin: "lists",
      generator: "chart",
      status: "published",
      track_count: 40,
      duration_ms: 1,
      cover: null,
    });
    entry.values = {
      "discover:never-heard": { theme: null, name: "", cover: null, tracks: [] },
      "discover:rediscover": [],
      "discover:genres": { families: [], others: [] },
      "discover:lists": [1, 2, 3, 4, 5, 6].map(auto),
    };
    const html = render(Discover).body;
    expect(html).toContain("Preis 6");
    expect(html).not.toContain("Alle anzeigen");
  });

  it("shows at most six of Wieder reinhören, under Für dich erstellt without a theme", () => {
    const album = (id: number) => ({ type: "album", id, name: `Album ${id}`, subtitle: "Band", cover: null, last_played: 0 });
    entry.values = {
      "discover:never-heard": { theme: null, name: "", cover: null, tracks: [] },
      "discover:rediscover": [1, 2, 3, 4, 5, 6, 7, 8].map(album),
      "discover:genres": { families: [], others: [] },
      "discover:lists": [],
    };
    const html = render(Discover).body;
    expect(html).toMatch(/<h2[^>]*>Für dich erstellt<\/h2>/);
    expect(html).toContain("Wieder reinhören");
    expect(html).toContain("Album 6");
    expect(html).not.toContain("Album 7");
  });

  it("lists all decades and rejects an unknown kind of all-page", () => {
    entry.values = {
      "discover:lists": [
        { id: 1, key: "decade:1980", name: "Die 80er", origin: "tags", generator: "tag", status: "published", track_count: 40, duration_ms: 1, cover: null },
      ],
    };
    const decades = render(DiscoverBrowse, { props: { kind: "all", value: "decade" } }).body;
    expect(decades).toContain("Jahrzehnte");
    expect(decades).toContain("/discover/decade/1980");
    expect(render(DiscoverBrowse, { props: { kind: "all", value: "foo" } }).body).toContain("Diese Seite gibt es nicht");
  });

  it("lists all countries on the page behind Alle anzeigen", () => {
    const country = (id: number, c: string) => ({
      id,
      key: `country:${c}`,
      name: `Musik aus ${c}`,
      origin: "tags",
      generator: "country",
      status: "published",
      track_count: 40,
      duration_ms: 1,
      cover: null,
    });
    entry.values = { "discover:lists": ["de", "se", "fr", "it", "es", "nl", "no"].map((c, i) => country(i + 1, c)) };
    const html = render(DiscoverBrowse, { props: { kind: "all", value: "country" } }).body;
    expect(html).toContain("Länder");
    expect(html).toContain("/discover/country/no");
    expect(html).toContain("/discover/country/de");
  });

  it("shows placeholders on the overview pages and Alle Genres until their lists are in", () => {
    entry.values = {};
    const browse = render(DiscoverBrowse, { props: { kind: "group", value: "charts" } }).body;
    expect(browse).toContain('aria-busy="true"');
    expect(browse).not.toContain("Lädt");
    expect(render(Genres).body).toContain('aria-busy="true"');
  });

  it("tells an admin how a country gets the playlist of its artists, and nobody else", () => {
    const list = (key: string, generator: string) => ({
      id: key.length,
      key,
      generator,
      origin: "lists",
      name: key,
      track_count: 30,
      cover: null,
      status: "published",
    });
    const charts = [list("chart:nr1-se-1980s", "chart")];
    const page = () => render(DiscoverBrowse, { props: { kind: "country", value: "se" } }).body;
    const before = session.user;
    try {
      session.user = { role: "admin" } as typeof session.user;
      entry.values = { "discover:lists": charts };
      expect(page()).toContain("Noch keine Playlist mit Künstlern aus diesem Land");
      expect(page()).toContain("/settings/interfaces");
      entry.values = { "discover:lists": [...charts, list("country:se", "country")] };
      expect(page()).not.toContain("Noch keine Playlist mit Künstlern");
      expect(page()).toContain("country:se"); // the playlist is on the page of its country
      session.user = { role: "user" } as typeof session.user;
      entry.values = { "discover:lists": charts };
      expect(page()).not.toContain("Noch keine Playlist mit Künstlern");
    } finally {
      session.user = before;
      entry.values = {};
    }
  });

  it("shows placeholders on Discover until the answers are in", () => {
    const html = render(Discover).body;
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("Gerade passend");
  });
});

describe("audium's playlist", () => {
  const auto = { id: 1, key: "chart:mix-calm", name: "Zuhause", origin: "lists", generator: "chart", track_count: 1, cover: null };
  const items = [{ reason: null, track: { id: 5, title: "Song", artist: "B", artists: [], artist_id: 2, album_id: 3, duration_ms: 1 } }];
  const toggle = () => render(AutoPlaylist, { props: { id: "1" } }).body.match(/<button[^>]*aria-label="In deiner Bibliothek speichern"[^>]*>/)?.[0];

  it("is saved and removed with a toggle in its head", () => {
    entry.values = { "auto:1": { auto, items } };
    mine.subscriptions = [];
    expect(toggle()).toContain('aria-pressed="false"');
    mine.subscriptions = [{ key: "chart:mix-calm", auto_id: 1 }] as typeof mine.subscriptions;
    expect(toggle()).toContain('aria-pressed="true"');
    mine.subscriptions = [];
  });
});

describe("audium's question", () => {
  it("asks with its own dialog and answers the caller", async () => {
    const answer = confirmDialog("Playlist löschen", "„Die 80er“ wirklich löschen?", "Löschen");
    await confirmModal.load();
    const html = render(Overlays).body;
    expect(html).toContain("Die 80er");
    expect(html).toContain("Abbrechen");
    expect(ui.confirm?.confirm).toBe("Löschen");
    ui.confirm!.resolve(true);
    expect(await answer).toBe(true);
    ui.confirm = null;
  });
});

describe("the sidebar", () => {
  it("lists the playlists and saved mixes, without a play button until one is pointed at", async () => {
    const { default: App } = await import("../App.svelte");
    const { session: s } = await import("./session.svelte");
    s.ready = true;
    mine.subscriptions = [{ key: "chart:mix-calm", auto_id: 3, name: "Zuhause", cover: null }] as typeof mine.subscriptions;
    const html = render(App).body;
    expect(html).toContain('href="/playlists/1"');
    expect(html).toContain('href="/discover/3"');
    expect(html).not.toContain("Liste 1 abspielen");
    mine.subscriptions = [];
  });

  it("shows the list the player is in in bold and the highlight colour, also while paused", async () => {
    const { default: App } = await import("../App.svelte");
    const { session: s } = await import("./session.svelte");
    s.ready = true;
    const now = () => render(App).body.match(/class="pl[^"]*\bnow\b[^"]*"/g)?.length ?? 0;
    player.source = { kind: "Playlist", name: "x", path: "/", ref: "playlist:1" };
    player.playing = false;
    expect(now()).toBe(1);
    player.source = { kind: "Album", name: "x", path: "/", ref: "album:3" };
    expect(now()).toBe(0);
    player.source = null;
  });

  it("marks the list that plays, and only while it plays", async () => {
    const { default: App } = await import("../App.svelte");
    const { session: s } = await import("./session.svelte");
    s.ready = true;
    mine.subscriptions = [{ key: "chart:mix-calm", auto_id: 3, name: "Zuhause", cover: null }] as typeof mine.subscriptions;
    const marks = () => render(App).body.match(/role="img" aria-label="Spielt"/g)?.length ?? 0;
    const source = (ref: string) => ({ kind: "Playlist", name: "x", path: "/", ref });
    player.source = source("playlist:1");
    player.playing = true;
    expect(marks()).toBe(1);
    player.source = source("auto:3");
    expect(marks()).toBe(1);
    player.source = source("album:3");
    expect(marks()).toBe(0);
    player.source = source("playlist:1");
    player.playing = false;
    expect(marks()).toBe(0);
    player.source = null;
    mine.subscriptions = [];
  });
});

describe("the Mix der Woche", () => {
  const mix = (saved: boolean) => playlist(7, { name: "Mix der Woche", kind: "weekly_mix", saved });
  const discoverEntries = () => {
    entry.values = {
      "discover:never-heard": { theme: null, tracks: [] },
      "discover:rediscover": [],
      "discover:genres": { families: [], others: [] },
      "discover:lists": [],
    };
  };

  it("is on Discover, by audium, with a heart that says whether it is in the playlists", () => {
    discoverEntries();
    mine.weeklyMix = mix(false) as unknown as typeof mine.weeklyMix;
    let html = render(Discover).body;
    expect(html).toContain("Mix der Woche");
    expect(html).toContain("von audium");
    expect(html).toContain("Zu den Playlists hinzufügen");
    expect(html).toContain('aria-pressed="false"');
    mine.weeklyMix = mix(true) as unknown as typeof mine.weeklyMix;
    html = render(Discover).body;
    expect(html).toContain("Aus den Playlists entfernen");
    expect(html).toContain('aria-pressed="true"');
    mine.weeklyMix = null;
  });

  it("is not on Discover without one", () => {
    discoverEntries();
    mine.weeklyMix = null;
    expect(render(Discover).body).not.toContain("Mix der Woche");
  });
});

describe("a question with two ways ahead", () => {
  it("shows both buttons and answers with the chosen one", async () => {
    const answer = choiceDialog("Doppelt", "Schon drin.", "Trotzdem", "Überspringen");
    await confirmModal.load();
    const html = render(Overlays).body;
    expect(html).toContain("Trotzdem");
    expect(html).toContain("Überspringen");
    answerConfirm("alt");
    expect(await answer).toBe("alt");
    expect(ui.confirm).toBeNull();

    const other = choiceDialog("Doppelt", "Schon drin.", "Trotzdem", "Überspringen");
    answerConfirm(true);
    expect(await other).toBe("confirm");

    const cancelled = choiceDialog("Doppelt", "Schon drin.", "Trotzdem", "Überspringen");
    answerConfirm(false);
    expect(await cancelled).toBeNull();
    ui.confirm = null;
  });
});
