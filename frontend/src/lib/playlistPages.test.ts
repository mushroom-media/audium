// One's own playlists and the ones audium makes have the same head: cover, kind, name, count, and
// only play, shuffle and "…" as buttons. What else there is to do is in the menu.
import { render } from "svelte/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, location: { href: "http://localhost/" } });

// The pages as the browser shows them when coming back to them: their playlist is remembered.
const entry = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("./router.svelte", async (original) => ({
  ...(await original<typeof import("./router.svelte")>()),
  recallEntry: (key: string) => entry.values[key],
}));

const { default: Playlist } = await import("../routes/Playlist.svelte");
const { default: AutoPlaylist } = await import("../routes/AutoPlaylist.svelte");
const { default: ContextMenu } = await import("./components/ContextMenu.svelte");
const { session } = await import("./session.svelte");
const { ui } = await import("./ui.svelte");

const playlist = {
  id: 1,
  name: "Meine",
  description: "Eine Beschreibung",
  visibility: "users",
  kind: "smart",
  rule: null,
  fill_rule: null,
  owner: { id: 1, username: "alice", display_name: "Alice" },
  role: "owner",
  version: 1,
  item_count: 20,
  duration_ms: 1000,
  cover: null,
  cover_preset: null,
  cover_source: "upload",
  created_at: 0,
  updated_at: 0,
};
const auto = {
  id: 1,
  key: "mix:1",
  name: "Mix",
  description: null,
  origin: "tags",
  generator: "custom",
  status: "published",
  access: "all",
  track_count: 3,
  list_size: 10,
  duration_ms: 1000,
  cover: null,
  cover_changeable: true,
};

const buttons = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);

beforeEach(() => {
  session.user = { id: 1, role: "admin" } as typeof session.user;
  ui.menu = null;
});

describe("the head of a playlist's page", () => {
  it("has the same buttons for one's own playlist and a mix", () => {
    entry.values = { "playlist:1": playlist, "auto:1": { auto, items: [] } };
    const own = render(Playlist, { props: { id: "1" } }).body;
    const mix = render(AutoPlaylist, { props: { id: "1" } }).body;
    for (const html of [own, mix]) {
      expect(html).toContain("Mehr zu ");
      expect(buttons(html).filter((label) => /Löschen|Teilen|Beschreibung|Umbenennen|bearbeiten/.test(label))).toEqual([]);
      expect(html).not.toContain("btn ghost");
      expect(html).toContain('class="art edit'); // the cover is changed by clicking it
    }
    expect(own).toContain("Eine Beschreibung");
    expect(own).toContain("Smart-Playlist");
    expect(mix).toContain("Automatische Playlist");
    expect(mix).toContain("von audium");
    expect(mix).toContain("3 von 10 Titeln");
  });
});

describe("the menu of a page's … button", () => {
  const actions = [{ icon: "trash" as const, label: "Löschen", run: () => {} }];
  const open = (subject: NonNullable<typeof ui.menu>["subject"]) => {
    ui.menu = { anchor: { x: 0, y: 0, above: 0, align: "end" }, label: "Mix", subject, returnFocus: null, opener: null, keyboard: false };
    return render(ContextMenu).body;
  };

  it("adds the page's own entries to a playlist's", () => {
    const html = open({ kind: "playlist", playlist, actions });
    expect(html).toContain('role="separator"');
    expect(html).toContain("Löschen");
    expect(html).toContain("Abspielen");
  });

  it("offers only those for a mix without a track to play", () => {
    const html = open({ kind: "tracks", tracks: [], actions });
    expect(html).toContain("Löschen");
    expect(html).not.toContain("Als Nächstes spielen");
  });
});
