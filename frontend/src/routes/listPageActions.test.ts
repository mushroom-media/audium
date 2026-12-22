// What the buttons of the list pages do (HeaderActions.svelte holds only their look and order): each
// page hands over what play, shuffle and the "…" menu do. The row is replaced by one that records
// them, so the test can press them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

type Props = {
  ref: string;
  title: string;
  play: () => unknown;
  shuffle?: () => unknown;
  openMenu: (e: MouseEvent) => void;
  heart?: (payload: unknown) => void;
  download?: { key: string };
};
const seen: Props[] = [];
const playTracks = vi.hoisted(() => vi.fn());

vi.mock("../lib/components/HeaderActions.svelte", () => ({
  default: (payload: unknown, props: Props) => {
    seen.push(props);
    props.heart?.(payload);
  },
}));
// The player is the real one, only starting a list is recorded instead of played.
vi.mock("../lib/player.svelte", async (original) => {
  const module = await original<typeof import("../lib/player.svelte")>();
  return { ...module, player: new Proxy(module.player, { get: (target, key) => (key === "playTracks" ? playTracks : Reflect.get(target, key)) }) };
});
vi.mock("../lib/ui.svelte", async (original) => ({ ...(await original<object>()), openMenu: vi.fn() }));

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", {
  location: { pathname: "/", search: "", href: "http://localhost/" },
  addEventListener: () => {},
  matchMedia: () => ({ matches: false }),
});
vi.stubGlobal("history", { state: null, pushState: () => {}, replaceState: () => {} });
vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));

const { rememberEntry } = await import("../lib/router.svelte");
const { openMenu } = await import("../lib/ui.svelte");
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

const pages = {
  Album: () => import("./Album.svelte"),
  AutoPlaylist: () => import("./AutoPlaylist.svelte"),
  Favorites: () => import("./Favorites.svelte"),
  NeverHeard: () => import("./NeverHeard.svelte"),
  Playlist: () => import("./Playlist.svelte"),
  Radio: () => import("./Radio.svelte"),
  Similar: () => import("./Similar.svelte"),
};

/** The row the page hands over, with the page's own buttons' actions. */
async function row(name: keyof typeof pages, props: Record<string, unknown> = {}): Promise<Props> {
  seen.length = 0;
  const { default: component } = await pages[name]();
  void render(component, { props: props as never }).body; // the body is built when read
  expect(seen).toHaveLength(1);
  return seen[0];
}
const press = async (action: (() => unknown) | undefined) => {
  await Promise.resolve(action?.()).catch(() => {});
};
const click = {} as MouseEvent;

beforeEach(() => {
  vi.mocked(openMenu).mockClear();
  playTracks.mockClear();
});

describe("what the buttons of the list pages do", () => {
  it("album: plays in order, shuffles, opens the album's menu", async () => {
    const album = {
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
    };
    rememberEntry("album:3", album);
    const r = await row("Album", { id: "3" });
    expect(r.ref).toBe("album:3");
    r.play();
    expect(playTracks).toHaveBeenLastCalledWith([track], 0, false, expect.objectContaining({ ref: "album:3" }));
    r.shuffle!();
    expect(playTracks).toHaveBeenLastCalledWith([track], null, true, expect.anything());
    r.openMenu(click);
    expect(openMenu).toHaveBeenCalledWith(click, { kind: "album", album }, "Album");
  });

  it("playlist: opens the playlist's menu", async () => {
    rememberEntry("playlist:7", playlist);
    const r = await row("Playlist", { id: "7" });
    expect(r.ref).toBe("playlist:7");
    await press(r.play);
    await press(r.shuffle);
    r.openMenu(click);
    expect(vi.mocked(openMenu).mock.calls[0][1]).toMatchObject({ kind: "playlist" });
    expect(r.download?.key).toBe("playlist:7");
  });

  it("mix: plays its tracks, has the heart, opens the menu of its tracks", async () => {
    rememberEntry("auto:9", { auto, items: [{ reason: null, track }] });
    const r = await row("AutoPlaylist", { id: "9" });
    r.play();
    expect(playTracks).toHaveBeenLastCalledWith([track], null, null, expect.objectContaining({ ref: "auto:9" }));
    r.shuffle!();
    expect(playTracks).toHaveBeenLastCalledWith([track], null, true, expect.anything());
    r.openMenu(click);
    expect(vi.mocked(openMenu).mock.calls[0][1]).toMatchObject({ kind: "tracks", download: { kind: "auto", ref: "9" } });
    expect(r.download?.key).toBe("auto:9");
  });

  it("favorites: opens the menu of the loaded favorites", async () => {
    mine.favoriteTracks = new Set([1]);
    const r = await row("Favorites");
    await press(r.play);
    await press(r.shuffle);
    r.openMenu(click);
    expect(vi.mocked(openMenu).mock.calls[0][1]).toMatchObject({ kind: "tracks" });
  });

  it("never heard: plays the week's tracks", async () => {
    rememberEntry("never-heard", { theme: null, name: "Noch nie gehört", description: "", cover: null, week_start: 0, next_at: 0, tracks: [track] });
    const r = await row("NeverHeard");
    r.play();
    expect(playTracks).toHaveBeenLastCalledWith([track], null, null, expect.objectContaining({ ref: "never-heard" }));
    r.shuffle!();
    expect(playTracks).toHaveBeenLastCalledWith([track], null, true, expect.anything());
    r.openMenu(click);
    expect(vi.mocked(openMenu).mock.calls[0][1]).toMatchObject({ kind: "tracks", tracks: [track] });
  });

  it("radio: no shuffle; 'Neu mischen' is in the menu", async () => {
    rememberEntry("radio:album:3", { seed: { name: "Album", by: "Band", cover: null }, tracks: [track], followLive: true });
    const r = await row("Radio", { kind: "album", id: "3" });
    expect(r.shuffle).toBeUndefined();
    r.openMenu(click);
    const subject = vi.mocked(openMenu).mock.calls[0][1] as { actions: { label: string; run: () => void }[] };
    expect(subject.actions.map((a) => a.label)).toEqual(["Neu mischen"]);
    subject.actions[0].run();
  });

  it("similar: plays the seed first, Radio is in the menu", async () => {
    rememberEntry("similar:1", { seed: track, tracks: [{ ...track, id: 5 }] });
    const r = await row("Similar", { id: "1" });
    r.play();
    expect(playTracks).toHaveBeenLastCalledWith([track, { ...track, id: 5 }], 0, undefined, expect.objectContaining({ ref: "similar:1" }));
    r.shuffle!();
    expect(playTracks).toHaveBeenLastCalledWith(expect.anything(), null, true, expect.anything());
    r.openMenu(click);
    const subject = vi.mocked(openMenu).mock.calls[0][1] as { actions: { label: string; run: () => void }[] };
    expect(subject.actions.map((a) => a.label)).toEqual(["Zum Radio"]);
    subject.actions[0].run();
  });
});
