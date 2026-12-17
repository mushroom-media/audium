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
const { default: AutoPlaylist } = await import("../routes/AutoPlaylist.svelte");
const { default: Overlays } = await import("./components/Overlays.svelte");
const { rewindBlock, confirmModal } = await import("./dialogs.svelte");
const { mine } = await import("./mine.svelte");
const { session } = await import("./session.svelte");
const { confirmDialog, ui } = await import("./ui.svelte");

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
    const html = render(Discover).body;
    expect(html).toContain("Gerade passend");
    expect(html).toContain("Rewind 2026");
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
});
