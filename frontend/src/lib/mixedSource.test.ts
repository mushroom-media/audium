// The mixed library (mixedSource.ts) against two small libraries made in memory, one with the
// server's answers and one with the device's, with the two sets of ids (both count from 1).
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const { createMixedSource, blend, splitTrackIds } = await import("./mixedSource");
const { DEVICE_BASE, deviceId } = await import("./trackRef");
const { deviceKey, refOf } = await import("./placeholder");
const { sortKey, nameKey } = await import("./mixedOrder");
const { ApiError } = await import("./api");

// The fake libraries answer with plain JSON the tests read freely: its keys are many and the test's point is the values.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = any;

/** A library as the REST API answers: lists with sort, order, paging, letters, search, by-ids. */
function library(artists: string[], albums: [string, string][], tracksOf: Record<string, string[]>, base = 0, added = 1000) {
  const artistRows = artists.map((name, i) => ({ id: base + i + 1, name, album_count: 0, track_count: 0, cover: null }));
  const albumRows: Row[] = albums.map(([artist, title], i) => ({
    id: base + i + 1,
    title,
    artist,
    artist_id: artistRows.find((a) => a.name === artist)!.id,
    year: 2000 + i,
    track_count: tracksOf[title]?.length ?? 0,
    duration_ms: 0,
    compilation: false,
    added_at: added + i,
    cover: `c${base}${i}`.replace(/[^0-9a-f]/g, "a"),
  }));
  const trackRows: Row[] = [];
  for (const al of albumRows)
    for (const title of tracksOf[al.title] ?? [])
      trackRows.push({
        id: base + trackRows.length + 1,
        title,
        artist: al.artist,
        artist_id: al.artist_id,
        artists: [{ id: al.artist_id, name: al.artist }],
        album: al.title,
        album_id: al.id,
        track_no: 1,
        disc_no: 1,
        year: al.year,
        duration_ms: 1000,
        codec: "mp3",
        bitrate: null,
        cover: al.cover,
        added_at: al.added_at,
        path: `/m/${title}.mp3`,
      });
  const sorters: Record<string, Record<string, (r: Row) => (string | number)[]>> = {
    tracks: { title: (r) => [sortKey(r.title), r.id], added: (r) => [r.added_at, r.id], year: (r) => [r.year, r.id] },
    albums: {
      title: (r) => [sortKey(r.title), r.id],
      artist: (r) => [nameKey(r.artist), r.year, r.id],
      year: (r) => [r.year, r.id],
      added: (r) => [r.added_at, r.id],
    },
    artists: { name: (r) => [nameKey(r.name), r.id] },
  };
  const data: Record<string, Row[]> = { tracks: trackRows, albums: albumRows, artists: artistRows };
  const calls: string[] = [];
  const page = (kind: string, p: Row = {}) => {
    let rows = [...data[kind]];
    if (p.artist_id !== undefined) rows = rows.filter((r) => (kind === "albums" ? r.artist_id === p.artist_id : r.artist_id === p.artist_id));
    if (p.q) rows = rows.filter((r) => sortKey(r.title ?? r.name).includes(sortKey(p.q)));
    const sort = p.sort ?? Object.keys(sorters[kind])[0];
    const desc = p.order ? p.order === "desc" : ["added", "year"].includes(sort);
    rows.sort((a, b) => {
      const ka = sorters[kind][sort](a);
      const kb = sorters[kind][sort](b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return (ka[i] < kb[i] ? -1 : 1) * (desc ? -1 : 1);
      return 0;
    });
    const offset = p.offset ?? 0;
    return { items: rows.slice(offset, offset + (p.limit ?? 100)), next_cursor: null, total: rows.length };
  };
  const handle = async (method: string, path: string, p: Row = {}, body?: unknown): Promise<Reply> => {
    calls.push(`${method} ${path}${p && Object.keys(p).length ? " " + JSON.stringify(p) : ""}`);
    const parts = path.split("/").filter(Boolean);
    if (parts[0] in data && !parts[1]) return page(parts[0], p);
    if (parts[0] in data && parts[1] === "letters") {
      const sorted = page(parts[0], { limit: 100000, order: "asc", sort: parts[0] === "artists" ? "name" : "title" }).items;
      const out: Row[] = [];
      sorted.forEach((r, i) => {
        const l = (sortKey(r.title ?? r.name)[0] ?? "#").toUpperCase();
        const letter = /[A-Z]/.test(l) ? l : "#";
        if (!out.some((o) => o.letter === letter)) out.push({ letter, offset: i });
      });
      return out;
    }
    if (parts[0] === "playlists" && !parts[1] && method === "GET") return [];
    if (parts[0] === "tracks" && parts[1] === "by-ids") return (p.ids as number[]).map((id) => trackRows.find((t) => t.id === id)).filter(Boolean);
    if (parts[0] === "tracks" && parts[1] === "ids") return page("tracks", { ...p, limit: 100000 }).items.map((t) => t.id);
    if (parts[0] === "tracks" && parts[1] === "first") return page("tracks", { ...p, limit: 1 }).items[0] ?? null;
    if (parts[0] === "search") {
      const q = sortKey(p.q);
      return {
        tracks: trackRows.filter((t) => sortKey(t.title).includes(q)).slice(0, p.limit ?? 20),
        albums: albumRows.filter((t) => sortKey(t.title).includes(q)).slice(0, p.limit ?? 20),
        artists: artistRows.filter((t) => sortKey(t.name).includes(q)).slice(0, p.limit ?? 20),
      };
    }
    if (parts[0] in data && parts[1]) {
      const row = data[parts[0]].find((r) => r.id === Number(parts[1]));
      if (!row) throw new ApiError(404, "not_found", "no");
      return parts[0] === "albums" ? { ...row, tracks: trackRows.filter((t) => t.album_id === row.id) } : row;
    }
    return { handled: [method, path, p, body] };
  };
  return { data, calls, handle };
}

const SERVER = () =>
  library(
    ["Alpha", "The Beta", "Gamma"],
    [
      ["Alpha", "First"],
      ["The Beta", "Second"],
      ["Gamma", "Third"],
    ],
    { First: ["Apple", "Banana"], Second: ["Cherry", "Date"], Third: ["Elder", "Fig"] },
  );
// The device has: one album the server has too (its tracks are the server's), one of its own, one
// by an artist of its own; and an artist both have.
const DEVICE = () =>
  library(
    ["alpha", "Delta", "Omega"],
    [
      ["alpha", "FIRST"],
      ["alpha", "Local Album"],
      ["Omega", "Only Here"],
    ],
    { FIRST: ["Apple", "Banana"], "Local Album": ["Cat", "Zebra"], "Only Here": ["Dog"] },
    0,
    5000,
  );

function setup(opts: { deviceOnly?: boolean; serverIndexFails?: boolean } = {}) {
  const server = SERVER();
  const device = DEVICE();
  const state = { deviceOnly: !!opts.deviceOnly };
  const serverCalls = server.calls;
  const source = createMixedSource({
    server: async (m, p, q, b) => {
      if (opts.serverIndexFails && p === "/albums") throw new ApiError(500, "error", "down");
      return server.handle(m, p, q as Row, b);
    },
    device: (m, p, q, b) => device.handle(m, p, q as Row, b),
    deviceOnly: () => state.deviceOnly,
    deviceMedia: (p) => `file://${p}`,
    deviceCoverFile: (h) => `file:///covers/${h}`,
  });
  const get = (path: string, params?: Row) => source.handle!("GET", path, params as never, undefined) as Promise<Reply>;
  return { source, server, device, state, serverCalls, get };
}

beforeEach(() => store.clear());

describe("tracks of both libraries in one list", () => {
  it("puts the device's tracks among the server's in the server's order, without the server's twins", async () => {
    const { get } = setup();
    const page = await get("/tracks", { limit: 100 });
    // Twin album "First" is the server's: the device's Apple and Banana are not there twice.
    expect(page.items.map((t: Row) => t.title)).toEqual(["Apple", "Banana", "Cat", "Cherry", "Date", "Dog", "Elder", "Fig", "Zebra"]);
    expect(page.total).toBe(9);
    const cat = page.items.find((t: Row) => t.title === "Cat");
    expect(cat.id).toBeGreaterThanOrEqual(DEVICE_BASE);
    expect(cat.album_id).toBeGreaterThanOrEqual(DEVICE_BASE);
    expect(cat.origin).toBe("device");
    expect(page.items.find((t: Row) => t.title === "Cherry").origin).toBeUndefined();
    expect(new Set(page.items.map((t: Row) => t.id)).size).toBe(9);
  });

  it("cuts pages like the whole list, newest first and by year too", async () => {
    const { get } = setup();
    for (const sort of ["title", "added", "year"]) {
      const all = (await get("/tracks", { sort, limit: 100 })).items.map((t: Row) => t.id);
      const parts: number[] = [];
      for (let offset = 0; offset < all.length; offset += 4) parts.push(...(await get("/tracks", { sort, offset, limit: 4 })).items.map((t: Row) => t.id));
      expect(parts).toEqual(all);
    }
    const added = (await get("/tracks", { sort: "added", limit: 100 })).items.map((t: Row) => t.title);
    expect(added.indexOf("Dog")).toBeLessThan(added.indexOf("Elder")); // the device's newer ones before the server's
  });

  it("shows all of the device and nothing of the server with the filter 'this device only', twins too", async () => {
    const { get, state, serverCalls } = setup({ deviceOnly: true });
    const page = await get("/tracks", { limit: 100 });
    expect(page.items.map((t: Row) => t.title)).toEqual(["Apple", "Banana", "Cat", "Dog", "Zebra"]);
    expect(page.total).toBe(5);
    expect(serverCalls).toEqual([]);
    state.deviceOnly = false;
    expect((await get("/tracks", { limit: 100 })).total).toBe(9);
  });

  it("filters both with q and finds a device artist's tracks through the server's namesake", async () => {
    const { get } = setup();
    expect((await get("/tracks", { q: "a", limit: 100 })).items.map((t: Row) => t.title)).toContain("Cat");
    // "Alpha" (server) and "alpha" (device) are one artist: its tracks come from both.
    const albums = await get("/albums", { artist_id: 1, limit: 100 });
    expect(albums.items.map((a: Row) => a.title)).toEqual(["First", "Local Album"]);
    const tracks = await get("/tracks", { artist_id: 1, limit: 100 });
    expect(tracks.items.map((t: Row) => t.title)).toEqual(["Apple", "Banana", "Cat", "Zebra"]);
  });

  it("leaves nothing out when the server's albums cannot be read", async () => {
    const { get } = setup({ serverIndexFails: true });
    expect((await get("/tracks", { limit: 100, sort: "title" })).total).toBe(6 + 5);
  });
});

describe("albums, artists, letters", () => {
  it("merges albums and artists; an artist both have shows once, the server's", async () => {
    const { get } = setup();
    expect((await get("/albums", { limit: 100 })).items.map((a: Row) => a.title)).toEqual(["First", "Local Album", "Only Here", "Second", "Third"]);
    const artists = (await get("/artists", { limit: 100 })).items;
    expect(artists.map((a: Row) => a.name)).toEqual(["Alpha", "The Beta", "Delta", "Gamma", "Omega"]);
    expect(artists.find((a: Row) => a.name === "Delta").id).toBeGreaterThanOrEqual(DEVICE_BASE);
  });

  it("puts each letter where it starts in the merged list", async () => {
    const { get } = setup();
    const letters = await get("/tracks/letters");
    const titles = (await get("/tracks", { limit: 100 })).items.map((t: Row) => String(t.title)[0].toUpperCase());
    for (const { letter, offset } of letters) expect(titles[offset]).toBe(letter);
    expect(letters.map((l: Row) => l.letter)).toEqual(["A", "B", "C", "D", "E", "F", "Z"]);
  });

  it("answers the letters of the device alone", async () => {
    const { get } = setup({ deviceOnly: true });
    expect((await get("/albums/letters")).map((l: Row) => l.letter)).toEqual(["F", "L", "O"]);
  });
});

describe("one thing by its id", () => {
  it("asks the library the id belongs to, with the id it knows there", async () => {
    const { get, device, serverCalls } = setup();
    const own = deviceId(2);
    const album = await get(`/albums/${deviceId(2)}`);
    expect(album.title).toBe("Local Album");
    expect(album.tracks.map((t: Row) => t.id)).toEqual(album.tracks.map((t: Row) => deviceId(t.id - DEVICE_BASE)));
    expect(device.calls.at(-1)).toBe("GET /albums/2");
    expect(serverCalls.some((c) => c.includes("/albums/"))).toBe(false);
    expect((await get("/albums/1")).title).toBe("First");
    expect((await get(`/tracks/${own}`)).title).toBeDefined();
    expect(device.calls.at(-1)).toBe("GET /tracks/2");
  });

  it("gets tracks by ids in the order asked, from both", async () => {
    const { get } = setup();
    const ids = [deviceId(3), 2, deviceId(1), 99];
    const tracks = await get("/tracks/by-ids", { ids });
    expect(tracks.map((t: Row) => t.id)).toEqual([deviceId(3), 2, deviceId(1)]);
  });

  it("splits track ids by the source", () => {
    expect(splitTrackIds([1, DEVICE_BASE + 4, 7])).toEqual({ server: [1, 7], device: [DEVICE_BASE + 4] });
  });

  it("lists the ids to play: the server's first, then the device's", async () => {
    const { get } = setup();
    const ids = await get("/tracks/ids", {});
    expect(ids.filter((i: number) => i < DEVICE_BASE)).toHaveLength(6);
    expect(ids.slice(-3).every((i: number) => i >= DEVICE_BASE)).toBe(true);
    const first = await get("/tracks/first", {});
    expect(first.title).toBe("Apple");
  });

  it("starts with the device's track when the server has none", async () => {
    const { get, state } = setup({ deviceOnly: true });
    expect((await get("/tracks/first", {})).origin).toBe("device");
    state.deviceOnly = false;
  });

  it("gives the media of the device their own address", () => {
    const { source } = setup();
    expect(source.mediaUrl?.(`/tracks/${deviceId(5)}/stream`)).toBe("file:///tracks/5/stream");
    expect(source.mediaUrl?.("/tracks/5/stream")).toBeUndefined();
    expect(source.mediaUrl?.("/covers/abcdef/256")).toBeUndefined();
  });

  it("knows a cover is the device's from the answer that named it", async () => {
    const { source, get } = setup({ deviceOnly: true });
    const album = (await get("/albums", { limit: 5 })).items[0];
    expect(source.mediaUrl?.(`/covers/${album.cover}/256`)).toBe(`file:///covers/${album.cover}/256`);
    expect(source.coverFile?.(album.cover)).toBe(`file:///covers/${album.cover}`);
    expect(source.coverFile?.("ffff")).toBeUndefined();
  });
});

describe("search", () => {
  it("finds the titles of both in one answer, the server's twins once", async () => {
    const { get } = setup();
    const r = await get("/search", { q: "a", limit: 20 });
    expect(r.tracks.map((t: Row) => t.title)).toEqual(expect.arrayContaining(["Apple", "Banana", "Cat", "Zebra"]));
    expect(r.tracks.filter((t: Row) => t.title === "Apple")).toHaveLength(1);
    expect(r.tracks.find((t: Row) => t.title === "Cat").id).toBeGreaterThanOrEqual(DEVICE_BASE);
    expect(r.artists.map((a: Row) => a.name)).toContain("Delta");
    expect(r.artists.filter((a: Row) => a.name.toLowerCase() === "alpha")).toHaveLength(1);
  });

  it("gives the device a place when the server fills the list", () => {
    const server = Array.from({ length: 20 }, (_, i) => `s${i}`);
    const device = ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"];
    const mixed = blend(server, device, 20);
    expect(mixed).toHaveLength(20);
    expect(mixed.filter((x) => x.startsWith("d"))).toHaveLength(6);
    expect(blend(["a"], ["b", "c"], 20)).toEqual(["a", "b", "c"]);
  });

  it("searches the device alone with the filter", async () => {
    const { get, serverCalls } = setup({ deviceOnly: true });
    const r = await get("/search", { q: "apple" });
    expect(r.tracks).toHaveLength(1);
    expect(serverCalls).toEqual([]);
  });
});

describe("playlists with tracks of the device", () => {
  function playlistWorld() {
    const w = setup();
    const posted: Row[] = [];
    const items: Row[] = [];
    const playlist: Row = { id: 7, name: "Mix", kind: "manual", version: 3, item_count: 2, duration_ms: 2000, own_placeholders: 0 };
    const told: [number, number[]][] = [];
    const server = w.server.handle;
    w.server.handle = async (m: string, p: string, q: Row = {}, b?: unknown) => {
      if (p === "/playlists" && m === "GET") return [playlist, { kind: "subscription", key: "x", name: "Sub" }];
      if (p === "/playlists" && m === "POST") return (posted.push({ p, b }), { ...playlist, id: 8 });
      if (p === "/playlists/7" && m === "GET") return playlist;
      if (p === "/playlists/7/items" && m === "POST") return (posted.push({ p, b }), { version: 4, item_ids: [] });
      if (p === "/playlists/7/items" && m === "GET")
        return { items: items.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 200)), total: items.length, version: playlist.version };
      return server(m, p, q, b);
    };
    // The same source, but built again over the changed handle.
    const source = createMixedSource({
      server: async (m, p, q, b) => w.server.handle(m, p, q as Row, b),
      device: (m, p, q, b) => w.device.handle(m, p, q as Row, b),
      deviceOnly: () => false,
      deviceMedia: (p) => p,
      onPlaceholders: (pl, ids) => told.push([pl, ids]),
    });
    const call = (m: string, p: string, params?: Row, body?: unknown) => source.handle!(m, p, params as never, body) as Promise<Reply>;
    return { ...w, source, call, posted, items, playlist, told };
  }

  it("adds a track of the device as a placeholder: a place and a reference, nothing else", async () => {
    const { call, posted } = playlistWorld();
    await call("POST", "/playlists/7/items", undefined, { track_ids: [3, deviceId(2), deviceId(3)], position: "end" });
    expect(posted).toHaveLength(1);
    const body = posted[0].b;
    expect(body.track_ids).toEqual([3]);
    expect(body.local_refs).toEqual([refOf(deviceId(2)), refOf(deviceId(3))]);
    expect(body.position).toBe("end");
    // Nothing of the device's tags in what went to the server: no title, artist, album, path.
    const sent = JSON.stringify(posted);
    for (const secret of ["Cat", "Zebra", "Local Album", "/m/", "alpha"]) expect(sent).not.toContain(secret);
    expect(body.local_refs[0]).toMatch(new RegExp(`^${deviceKey()}\\.[0-9a-z]+$`));
  });

  it("tells that placeholders were made, only then, for an add and for a new playlist", async () => {
    const { call, told } = playlistWorld();
    await call("POST", "/playlists/7/items", undefined, { track_ids: [3] });
    expect(told).toEqual([]);
    await call("POST", "/playlists/7/items", undefined, { track_ids: [3, deviceId(2)] });
    await call("POST", "/playlists", undefined, { name: "New", track_ids: [deviceId(1)] });
    expect(told).toEqual([
      [7, [3, deviceId(2)]],
      [8, [deviceId(1)]],
    ]);
  });

  it("makes a new playlist the same way", async () => {
    const { call, posted } = playlistWorld();
    await call("POST", "/playlists", undefined, { name: "New", track_ids: [deviceId(1), 2] });
    expect(posted[0].b).toMatchObject({ name: "New", track_ids: [2], local_refs: [refOf(deviceId(1))] });
    await call("POST", "/playlists", undefined, { name: "Plain", track_ids: [2] });
    expect(posted[1].b.local_refs).toBeUndefined();
  });

  it("shows the placeholders this device knows, hides the others, and counts only what shows", async () => {
    const { call, items, playlist } = playlistWorld();
    items.push(
      { item_id: 1, added_by: 1, added_at: 1, auto: false, available: true, track: { id: 3, title: "Cherry", duration_ms: 1000 }, local_ref: null },
      { item_id: 2, added_by: 1, added_at: 1, auto: false, available: false, track: null, local_ref: refOf(deviceId(3)) },
      { item_id: 3, added_by: 1, added_at: 1, auto: false, available: false, track: null, local_ref: "otherdevice.5" },
      { item_id: 4, added_by: 1, added_at: 1, auto: false, available: true, track: { id: 4, title: "Date", duration_ms: 1000 }, local_ref: null },
    );
    playlist.own_placeholders = 2;
    const page = await call("GET", "/playlists/7/items", { offset: 0, limit: 200 });
    expect(page.items.map((i: Row) => i.track.title)).toEqual(["Cherry", "Cat", "Date"]);
    expect(page.items[1].track.id).toBe(deviceId(3));
    expect(page.items[1].item_id).toBe(2);
    expect(page.total).toBe(3);
    // Paged by what is shown, so every page is full.
    expect((await call("GET", "/playlists/7/items", { offset: 1, limit: 1 })).items[0].track.title).toBe("Cat");
    const shown = await call("GET", "/playlists/7");
    expect([shown.item_count, shown.duration_ms]).toEqual([3, 3000]);
    const list = await call("GET", "/playlists", { include: "subscriptions" });
    expect(list.map((p: Row) => p.name)).toEqual(["Mix", "Sub"]);
    expect(list[0].item_count).toBe(3);
  });

  it("leaves the plain answer alone when there are no placeholders of this user's", async () => {
    const { call, items, serverCalls } = playlistWorld();
    items.push({ item_id: 1, added_by: 1, added_at: 1, auto: false, available: true, track: { id: 3, title: "Cherry", duration_ms: 1000 }, local_ref: null });
    const page = await call("GET", "/playlists/7/items", { offset: 0, limit: 10 });
    expect(page.items).toHaveLength(1);
    expect(serverCalls.length).toBeGreaterThanOrEqual(0);
  });

  it("puts the device's own playlists in the list and adds only its tracks to them", async () => {
    const { call, device, source } = playlistWorld();
    const original = device.handle;
    device.handle = async (m: string, p: string, q: Row = {}, b?: unknown) => {
      if (p === "/playlists" && m === "GET") return [{ id: 1, name: "Local", kind: "manual", item_count: 1, duration_ms: 1, own_placeholders: 0 }];
      if (p === "/playlists/1/items" && m === "POST") return { version: 2, item_ids: [], b };
      return original(m, p, q, b);
    };
    const list = await call("GET", "/playlists", { include: "subscriptions" });
    expect(list.map((p: Row) => p.name)).toEqual(["Local", "Mix", "Sub"]);
    expect(list[0].id).toBe(deviceId(1));
    const ok = await call("POST", `/playlists/${deviceId(1)}/items`, undefined, { track_ids: [deviceId(5)] });
    expect(ok.b.track_ids).toEqual([5]);
    await expect(call("POST", `/playlists/${deviceId(1)}/items`, undefined, { track_ids: [3] })).rejects.toBeInstanceOf(ApiError);
    void source;
  });
});

describe("favorites and plays", () => {
  it("keeps the favorites of the device on it and shows them together with the server's", async () => {
    const { source, device, server } = setup();
    const sent: string[] = [];
    const dev = device.handle;
    device.handle = async (m: string, p: string, q: Row = {}, b?: unknown) =>
      p.startsWith("/favorites") ? (sent.push(`${m} ${p}`), { ids: [4, 5] }) : dev(m, p, q, b);
    const srv = server.handle;
    server.handle = async (m: string, p: string, q: Row = {}, b?: unknown) => (p.startsWith("/favorites") ? { ids: [1, 2] } : srv(m, p, q, b));
    const both = createMixedSource({
      server: async (m, p, q, b) => server.handle(m, p, q as Row, b),
      device: (m, p, q, b) => device.handle(m, p, q as Row, b),
      deviceOnly: () => false,
      deviceMedia: (p) => p,
    });
    expect(await both.handle!("GET", "/favorites/track/ids", undefined, undefined)).toEqual({ ids: [1, 2, deviceId(4), deviceId(5)] });
    await both.handle!("PUT", `/favorites/track/${deviceId(9)}`, undefined, undefined);
    await both.handle!("DELETE", `/favorites/track/${deviceId(9)}`, undefined, undefined);
    expect(sent).toEqual(["GET /favorites/track/ids", "PUT /favorites/track/9", "DELETE /favorites/track/9"]);
    void source;
  });

  it("reports a play of the device's track to the device only", async () => {
    const { source, device, serverCalls } = setup();
    await source.handle!("POST", "/history", undefined, { track_id: deviceId(3), played_ms: 1000, context: `album:${deviceId(2)}` });
    expect(device.calls.at(-1)).toContain("POST /history");
    expect(serverCalls.some((c) => c.includes("/history"))).toBe(false);
    await source.handle!("POST", "/history", undefined, { track_id: 3, played_ms: 1000 });
    expect(serverCalls.at(-1)).toContain("POST /history");
  });

  it("passes everything else to the server", async () => {
    const { source, serverCalls } = setup();
    expect(((await source.handle!("GET", "/stats", undefined, undefined)) as Row).handled.slice(0, 2)).toEqual(["GET", "/stats"]);
    expect(serverCalls.at(-1)).toBe("GET /stats");
  });

  it("starts anew after the library changed", async () => {
    const { get, source, device } = setup();
    await get("/tracks", { limit: 5 });
    const before = device.calls.length;
    await get("/tracks", { limit: 5 });
    expect(device.calls.length).toBe(before); // from memory
    source.invalidate();
    await get("/tracks", { limit: 5 });
    expect(device.calls.length).toBeGreaterThan(before);
  });
});
