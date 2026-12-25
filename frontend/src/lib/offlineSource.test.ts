// The app offline (offlineSource.ts, offlineMode.svelte.ts): the pages are answered from the
// downloads in the server's shapes, only with what is downloaded; offline and back are switched
// as the link says.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");
const store = new Map<string, string>([["audium.connection", JSON.stringify({ server: "http://nas:8091", token: "t" })]]);
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const track = (id: number, album_id: number, title: string, artist = "Rine", track_no = 1) => ({
  id,
  title,
  album_id,
  album: `Album ${album_id}`,
  artist,
  artist_id: artist === "Rine" ? 1 : 2,
  duration_ms: 1000,
  track_no,
  disc_no: 1,
  year: 1998,
  cover: `c${album_id}`,
  path: `C:/Data/downloads/ab/${id}.mp3`,
});
const catalog = {
  sets: [
    { kind: "album", ref: "7", meta: { name: "Album 7" }, tracks: [2, 1] },
    { kind: "playlist", ref: "3", meta: { name: "Mix" }, tracks: [3, 1] },
    { kind: "favorites", ref: "tracks", meta: null, tracks: [3] },
    { kind: "auto", ref: "5", meta: { name: "Mix" }, tracks: [2] },
  ],
  covers: ["c7", "a1"],
  artist_covers: { "1": "a1", "2": "gone" },
  covers_dir: "C:/Data/downloads/ab/covers",
  tracks: [track(1, 7, "Beta", "Rine", 2), track(2, 7, "Alpha", "Rine", 1), track(3, 8, "Zeta", "Ixto")],
};
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string) => Promise.resolve(cmd === "download_catalog" ? catalog : null),
    convertFileSrc: (path: string, protocol: string) => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
  },
});

let O: typeof import("./offlineSource");
beforeAll(async () => {
  O = await import("./offlineSource");
  O.useCatalog(catalog as never);
});

describe("the downloads answer offline", () => {
  it("lists only the downloaded albums, with their tracks in disc order", () => {
    const albums = O.answer("GET", "/albums", { sort: "title" }) as { items: { id: number; track_count: number }[]; total: number };
    expect(albums.items.map((a) => [a.id, a.track_count])).toEqual([
      [7, 2],
      [8, 1],
    ]);
    const album = O.answer("GET", "/albums/7", undefined) as { tracks: { title: string }[] };
    expect(album.tracks.map((t) => t.title)).toEqual(["Alpha", "Beta"]);
    expect(() => O.answer("GET", "/albums/99", undefined)).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("filters, sorts and finds as the server does", () => {
    expect((O.answer("GET", "/tracks", { sort: "title" }) as { items: { title: string }[] }).items.map((t) => t.title)).toEqual(["Alpha", "Beta", "Zeta"]);
    expect(O.answer("GET", "/tracks/letters", {})).toEqual([
      { letter: "A", offset: 0 },
      { letter: "B", offset: 1 },
      { letter: "Z", offset: 2 },
    ]);
    expect(O.answer("GET", "/tracks/ids", { artist_id: 2 })).toEqual([3]);
    const found = O.answer("GET", "/search", { q: "ixto" }) as { tracks: unknown[]; artists: { name: string }[] };
    expect([found.tracks.length, found.artists.map((a) => a.name)]).toEqual([1, ["Ixto"]]);
  });

  it("keeps a downloaded playlist in its order, and the favorites", () => {
    // A downloaded mix is a playlist offline too, apart by its negative id.
    expect((O.answer("GET", "/playlists", undefined) as { id: number; name: string; item_count: number }[]).map((p) => [p.id, p.name, p.item_count])).toEqual([
      [3, "Mix", 2],
      [-5, "Mix", 1],
    ]);
    expect((O.answer("GET", "/playlists/-5/items", {}) as { items: { track: { id: number } }[] }).items.map((i) => i.track.id)).toEqual([2]);
    const items = O.answer("GET", "/playlists/3/items", {}) as { items: { track: { id: number } }[] };
    expect(items.items.map((i) => i.track.id)).toEqual([3, 1]);
    expect(O.answer("GET", "/favorites/track/ids", undefined)).toEqual({ type: "track", ids: [3] });
  });

  it("plays from the files, takes plays for later, and changes nothing", () => {
    expect(O.offlineSource.mediaUrl!("/tracks/1/stream")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Data/downloads/ab/1.mp3")}`);
    // A downloaded cover from its file; another the server's address (maybe cached by the web view).
    expect(O.offlineSource.mediaUrl!("/covers/c7/256")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Data/downloads/ab/covers/c7.jpg")}`);
    expect(O.offlineSource.mediaUrl!("/covers/c8/256")).toBeUndefined();
    expect(O.answer("POST", "/history", undefined, { track_id: 1, played_ms: 0 })).toEqual({ id: -1 });
    expect(() => O.answer("POST", "/playlists", undefined)).toThrow(expect.objectContaining({ status: 503 }));
    // Its playlists and favorites are shown, but nothing can be changed (isDemo).
    expect([O.offlineSource.can.playlists, O.offlineSource.can.edit]).toEqual([true, false]);
    // Logging in and its tokens wait for the server, as before.
    expect(O.offlineSource.passes!("/auth/me")).toBe(true);
    expect(O.offlineSource.passes!("/albums")).toBe(false);
  });
});

describe("an artist's page offline", () => {
  it("lists their albums once, and the albums they appear on apart, as the server", () => {
    // Ixto (artist 2) has a track on Rine's album 7 too.
    O.useCatalog({ ...catalog, tracks: [...catalog.tracks, track(4, 7, "Gast", "Ixto", 3)] } as never);
    const ids = (p: Record<string, number>) => (O.answer("GET", "/albums", p) as { items: { id: number }[] }).items.map((a) => a.id);
    expect(ids({ artist_id: 1 })).toEqual([7]);
    expect(ids({ artist_id: 2 })).toEqual([8]);
    expect(ids({ appears_on: 2 })).toEqual([7]);
    expect(ids({ appears_on: 1 })).toEqual([]);
    // Rine's tracks: hers and the guest's on her album.
    expect(O.answer("GET", "/tracks/ids", { artist_id: 1 })).toEqual(expect.arrayContaining([1, 2, 4]));
    O.useCatalog(catalog as never);
  });

  it("says in the page's words what is not downloaded", () => {
    expect(() => O.answer("GET", "/albums/99", undefined)).toThrow(expect.objectContaining({ message: "Das ist nicht heruntergeladen." }));
  });
});

const libraryAlbumParamsComplete = () => ({ sort: "title", q: "", complete: 1 });

describe("the library's albums offline: whole ones first", () => {
  // Album 7 downloaded whole (its set: tracks 1, 2); album 9 as an album, but only 1 of its 3
  // tracks done yet; album 8 with a single track downloaded alone (how many it has: not known).
  const withParts = {
    ...catalog,
    sets: [...catalog.sets, { kind: "album", ref: "9", meta: { name: "Album 9" }, tracks: [5, 6, 7] }],
    tracks: [...catalog.tracks, track(5, 9, "Neun")],
  };
  type Listed = { items: { id: number; partial?: { have: number; of: number | null } }[]; total: number };
  const list = (p: Record<string, string | number>) => O.answer("GET", "/albums", { sort: "title", ...p }) as Listed;

  it("without a filter lists only the albums downloaded whole, the A–Z index too", async () => {
    const { libraryAlbumParams } = await import("./offlineAlbums");
    O.useCatalog(withParts as never);
    const params = libraryAlbumParams("title", "", true);
    expect(list(params).items.map((a) => [a.id, a.partial])).toEqual([[7, undefined]]);
    expect(list(params).total).toBe(1);
    expect(O.answer("GET", "/albums/letters", params)).toEqual([{ letter: "A", offset: 0 }]);
    O.useCatalog(catalog as never);
  });

  it("with a filter also the partly downloaded ones, saying how much of them is there", async () => {
    const { libraryAlbumParams } = await import("./offlineAlbums");
    O.useCatalog(withParts as never);
    expect(list(libraryAlbumParams("title", "album", true)).items.map((a) => [a.id, a.partial])).toEqual([
      [7, undefined],
      [8, { have: 1, of: null }],
      [9, { have: 1, of: 3 }],
    ]);
    O.useCatalog(catalog as never);
  });

  it("counts an album as whole when all its tracks came one by one, once its size is known", () => {
    // Album 8 has one track in all: it was downloaded alone, with a playlist. Album 9 has three, one is there.
    O.useCatalog({ ...withParts, album_totals: { "8": 1, "9": 3 } } as never);
    const all = list({ sort: "title", q: "album" }).items.map((a) => [a.id, a.partial]);
    expect(all).toEqual([
      [7, undefined],
      [8, undefined],
      [9, { have: 1, of: 3 }],
    ]);
    expect(list(libraryAlbumParamsComplete()).items.map((a) => a.id)).toEqual([7, 8]);
    O.useCatalog(catalog as never);
  });

  it("says how many of an album are there when its size is known and it is not all", () => {
    O.useCatalog({ ...withParts, album_totals: { "8": 12 } } as never);
    expect(list({ sort: "title", q: "album" }).items.find((a) => a.id === 8)?.partial).toEqual({ have: 1, of: 12 });
    O.useCatalog(catalog as never);
  });

  it("with a search too", () => {
    O.useCatalog(withParts as never);
    const found = O.answer("GET", "/search", { q: "album 9" }) as { albums: { id: number; partial?: unknown }[] };
    expect(found.albums).toEqual([expect.objectContaining({ id: 9, partial: { have: 1, of: 3 } })]);
    O.useCatalog(catalog as never);
  });

  it("shows an artist's own picture when it was downloaded, else the newest cover", () => {
    const rine = O.answer("GET", "/artists/1", undefined) as { cover: string | null; fallback_cover: string | null };
    expect(rine.cover).toBe("a1");
    expect(O.offlineSource.mediaUrl!("/covers/a1/256")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Data/downloads/ab/covers/a1.jpg")}`);
    const ixto = O.answer("GET", "/artists/2", undefined) as { cover: string | null; fallback_cover: string | null };
    expect([ixto.cover, ixto.fallback_cover]).toEqual([null, "c8"]);
  });

  it("tells who a downloaded playlist is by, mixes are audium's", async () => {
    const byLine = async (set: object) => {
      O.useCatalog({ ...catalog, sets: [set] } as never);
      const [p] = O.answer("GET", "/playlists", undefined) as { role: string; kind: string; owner: { display_name: string } }[];
      return (await import("./owner")).byLine(p);
    };
    expect(await byLine({ kind: "playlist", ref: "3", meta: { name: "Ost", owner: "Anna", role: "viewer" }, tracks: [3] })).toBe("von Anna");
    expect(await byLine({ kind: "playlist", ref: "3", meta: { name: "Ost", owner: "Jo", role: "owner" }, tracks: [3] })).toBe("von dir");
    expect(
      await byLine({ kind: "playlist", ref: "3", meta: { name: "Mix der Woche", owner: "Jo", role: "owner", playlistKind: "weekly_mix" }, tracks: [3] }),
    ).toBe("von audium");
    expect(await byLine({ kind: "auto", ref: "5", meta: { name: "Mix" }, tracks: [2] })).toBe("von audium");
    O.useCatalog(catalog as never);
  });

  it("leaves artists, tracks and playlists as they were", () => {
    O.useCatalog(withParts as never);
    expect((O.answer("GET", "/albums", { artist_id: 2 }) as Listed).items.map((a) => a.id)).toEqual([8]);
    expect((O.answer("GET", "/tracks", { sort: "title" }) as { total: number }).total).toBe(4);
    expect((O.answer("GET", "/artists", {}) as { total: number }).total).toBe(2);
    expect((O.answer("GET", "/playlists", undefined) as unknown[]).length).toBe(2);
    O.useCatalog(catalog as never);
  });
});

describe("offline and back", () => {
  it("switches to the downloads when the server is away, back when it answers", async () => {
    const { link } = await import("./link.svelte");
    const src = await import("./source.svelte");
    const M = await import("./offlineMode.svelte");
    const ui = await import("./ui.svelte");
    const epoch = link.epoch;
    link.offline = true;
    await M.goOffline();
    expect(src.activeSource().kind).toBe("offline");
    expect(link.epoch).toBe(epoch + 1);
    link.offline = false;
    M.goOnline();
    expect(src.activeSource().kind).toBe("server");
    expect(link.epoch).toBe(epoch + 2);
    // said by the shell, once for every way back (linkNotice.svelte.ts)
    expect(ui.ui.toast).toBeNull();
  });
});

describe("downloaded tracks play from their files", () => {
  it("hands the files to the player while the server is the source, only for what is downloaded", async () => {
    const api = await import("./api");
    const src = await import("./source.svelte");
    src.useSource(src.serverSource);
    O.useCatalog(catalog as never);
    expect(api.downloadedFile(1)).toContain("1.mp3");
    expect(api.downloadedFile(99)).toBeUndefined();
    expect(api.streamUrl(1, "raw")).toBe(api.downloadedFile(1));
    expect(api.streamUrl(99, "raw")).toContain("/tracks/99/stream");
  });

  it("counts every change of the downloads, and has no files without any", async () => {
    const api = await import("./api");
    const rev = api.downloaded.rev;
    O.useCatalog({ sets: [], tracks: [] });
    expect(api.downloaded.rev).toBe(rev + 1);
    expect(api.downloaded.file).toBeNull();
    O.useCatalog(catalog as never);
  });

  it("reads the catalog again when the downloads changed", async () => {
    const api = await import("./api");
    const M = await import("./offlineMode.svelte");
    O.useCatalog({ sets: [], tracks: [] });
    await M.refreshCatalog();
    expect(api.downloadedFile(1)).toContain("1.mp3");
  });
});
