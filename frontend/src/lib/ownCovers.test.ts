// Covers the user sets themself on the device's own music (ticket "Cover im Gerätemodus"): the
// album's menu and dialog and the playlist's picture, with no online search and no admin needed.
import { render } from "svelte/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, location: { href: "http://localhost/" } });

const entry = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("./router.svelte", async (original) => ({
  ...(await original<typeof import("./router.svelte")>()),
  recallEntry: (key: string) => entry.values[key],
}));

const { ALL, ownCovers, serverSource, useSource } = await import("./source.svelte");
const { default: Playlist } = await import("../routes/Playlist.svelte");
const { default: ContextMenu } = await import("./components/ContextMenu.svelte");
const { default: AlbumCover } = await import("./components/AlbumCover.svelte");
const { session } = await import("./session.svelte");
const { ui } = await import("./ui.svelte");

const answers: string[] = [];
const device = {
  kind: "local" as const,
  can: { ...ALL, analysis: false, discover: false, users: false, remote: false, admin: false, radio: false },
  handle: async (method: string, path: string) => {
    answers.push(`${method} ${path}`);
    return { custom_cover: true };
  },
};

const playlist = {
  id: 1,
  name: "Meine",
  description: null,
  visibility: "private",
  kind: "manual",
  rule: null,
  fill_rule: null,
  owner: { id: 0, username: "device", display_name: "" },
  role: "owner",
  version: 1,
  item_count: 0,
  duration_ms: 0,
  cover: null,
  cover_preset: null,
  cover_source: "auto",
  created_at: 0,
  updated_at: 0,
};
const album = { id: 3, title: "Erstes", artist: "Anna", artist_id: 1 };

beforeEach(() => {
  session.user = { id: 1, role: "user" } as typeof session.user;
  ui.menu = null;
  answers.length = 0;
});
afterEach(() => useSource(serverSource));

function albumMenu() {
  ui.menu = {
    anchor: { x: 0, y: 0, above: 0, align: "end" },
    label: "Erstes",
    subject: { kind: "album", album, tracks: [] } as never,
    returnFocus: null,
    opener: null,
    keyboard: false,
  };
  return render(ContextMenu).body;
}

describe("covers set by the user on the device", () => {
  it("only the device's own music has them; a server leaves them to its admin", () => {
    expect(ownCovers()).toBe(false);
    useSource(device);
    expect(ownCovers()).toBe(true);
  });

  it("puts 'Albumcover' in every album's menu, for anyone", () => {
    expect(albumMenu()).not.toContain("Albumcover");
    useSource(device);
    expect(albumMenu()).toContain("Albumcover");
  });

  it("lets the owner of a playlist change its cover by clicking it", () => {
    entry.values = { "playlist:1": playlist };
    // Downloads of a server (no users, no covers of their own) leave it out.
    useSource({ ...device, kind: "offline" });
    expect(render(Playlist, { props: { id: "1" } }).body).not.toContain('class="art edit');
    useSource(device);
    expect(render(Playlist, { props: { id: "1" } }).body).toContain('class="art edit');
  });

  it("asks for a picture and offers to remove it, but never searches online", () => {
    useSource(device);
    const html = render(AlbumCover, { props: { album, onclose: () => {} } }).body;
    expect(html).toContain("Eigenes Bild wählen");
    expect(html).toContain("Entfernen");
    expect(html).toContain("Das Bild bleibt auf diesem Gerät");
    expect(html).not.toContain("Online suchen");
    expect(html).not.toContain("MusicBrainz");
    expect(html).toContain('accept="image/jpeg,image/png,image/webp"');
    expect(answers).toEqual(["GET /albums/3"]);
  });

  it("keeps the server's dialog as it was", () => {
    const html = render(AlbumCover, { props: { album, onclose: () => {} } }).body;
    expect(html).toContain("Online suchen");
    expect(html).toContain("Eigenes hochladen");
    expect(html).toContain("MusicBrainz");
  });
});
