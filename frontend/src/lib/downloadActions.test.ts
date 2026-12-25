// Downloading from menus and pages (downloadActions.ts): which set a menu downloads, downloading
// and removing in turn, the favorite songs kept in step with the hearts.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const calls: [string, Record<string, unknown>][] = [];
let sets: { kind: string; ref: string; tracks: number; done: number; failed: number }[] = [];
let failRemove = false;
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: Record<string, unknown>) => {
      calls.push([cmd, args]);
      if (cmd === "download_add")
        sets.push({ kind: args.kind as string, ref: args.reference as string, tracks: (args.tracks as unknown[]).length, done: 0, failed: 0 });
      if (cmd === "download_remove" && failRemove) return Promise.reject(new Error("disk"));
      if (cmd === "download_remove") sets = sets.filter((s) => !(s.kind === args.kind && s.ref === args.reference));
      return Promise.resolve(cmd === "download_state" ? { tracks: {}, bytes: 0, sets } : null);
    },
  },
});
const track = (id: number) => ({ id, title: `T${id}` }) as Track;
const asked: [string, unknown][] = [];
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  currentConnection: () => ({ server: "http://nas:8091", token: "t" }),
  get: (path: string, params?: { ids?: number[]; offset?: number; limit?: number }) => {
    asked.push([path, params]);
    if (path === "/albums/7") return Promise.resolve({ tracks: [track(1), track(2)] });
    if (path === "/tracks/by-ids") return slow.then(() => params!.ids!.map(track));
    // Playlist 3: 700 tracks, the first unavailable; playlist 4: none there any more.
    if (path === "/playlists/3/items") {
      const { offset = 0, limit = 500 } = params as { offset?: number; limit?: number };
      const all = Array.from({ length: 700 }, (_, i) => ({ available: i > 0, track: track(1000 + i) }));
      return Promise.resolve({ items: all.slice(offset, offset + limit), total: 700 });
    }
    if (path === "/playlists/4/items") return Promise.resolve({ items: [{ available: false, track: track(1) }], total: 1 });
    if (path === "/playlists/3") return Promise.resolve({ name: "Long" });
    if (path === "/playlists/9") return Promise.reject({ status: 404 });
    if (path === "/autoplaylists/5") return Promise.resolve({ name: "Mix" });
    if (path === "/autoplaylists/5/items") return Promise.resolve({ items: [{ track: track(50) }, { track: null }, { track: track(51) }] });
    return Promise.reject(new Error(path));
  },
}));
let slow: Promise<void> = Promise.resolve();
const toasts: string[] = [];
vi.mock("./ui.svelte", async (original) => ({ ...(await original<typeof import("./ui.svelte")>()), toast: (s: string) => toasts.push(s) }));

let A: typeof import("./downloadActions");
beforeAll(async () => {
  A = await import("./downloadActions");
});
beforeEach(() => {
  calls.length = 0;
  asked.length = 0;
});

const album = { kind: "album" as const, album: { id: 7, title: "Seven" } as never };

describe("downloading from menus and pages", () => {
  it("keeps who a playlist is by, to say it offline", () => {
    expect(A.ownerOf({ owner: { display_name: "Anna", username: "anna" }, role: "viewer", kind: "manual" })).toEqual({
      owner: "Anna",
      role: "viewer",
      playlistKind: "manual",
    });
    // Without a display name the user name stands in; without an owner nothing is kept.
    expect(A.ownerOf({ owner: { display_name: "", username: "anna" } }).owner).toBe("anna");
    expect(A.ownerOf({}).owner).toBeUndefined();
  });

  it("downloads an album, a playlist or one track; not an artist or several tracks", () => {
    expect(A.setOf(album)).toEqual({ kind: "album", ref: "7", name: "Seven" });
    expect(A.setOf({ kind: "playlist", playlist: { id: 3, name: "Mix" } as never })).toEqual({ kind: "playlist", ref: "3", name: "Mix" });
    expect(A.setOf({ kind: "tracks", tracks: [track(9)] })).toEqual({ kind: "track", ref: "9", name: "T9" });
    expect(A.setOf({ kind: "tracks", tracks: [track(1), track(2)] })).toBeNull();
    expect(A.setOf({ kind: "artist", artist: { id: 1 } as never })).toBeNull();
  });

  it("downloads in the chosen quality, then takes it away again", async () => {
    store.set("audium.downloads", JSON.stringify({ quality: "original" }));
    await A.toggleDownload(album);
    const add = calls.find(([c]) => c === "download_add")![1];
    expect(add).toMatchObject({ server: "http://nas:8091", kind: "album", reference: "7", meta: { name: "Seven" }, stream: "format=raw" });
    expect((add.tracks as Track[]).map((t) => t.id)).toEqual([1, 2]);
    expect(toasts.at(-1)).toContain("Seven");
    await A.toggleDownload(album);
    expect(calls).toContainEqual(["download_remove", { server: "http://nas:8091", kind: "album", reference: "7" }]);
  });

  it("keeps the favorite songs downloaded as the hearts say, in batches", async () => {
    const ids = new Set(Array.from({ length: 250 }, (_, i) => i + 1));
    await A.syncFavorites(ids);
    expect(asked.filter(([p]) => p === "/tracks/by-ids").map(([, q]) => (q as { ids: number[] }).ids.length)).toEqual([100, 100, 50]);
    const add = calls.find(([c]) => c === "download_add")![1];
    expect(add).toMatchObject({ kind: "favorites", reference: "tracks" });
    expect((add.tracks as Track[]).length).toBe(250);
    // Switched off: the favorites' downloads go.
    store.set("audium.downloads", JSON.stringify({ favorites: false }));
    await A.syncFavorites(ids);
    expect(calls).toContainEqual(["download_remove", { server: "http://nas:8091", kind: "favorites", reference: "tracks" }]);
  });

  it("downloads a long playlist whole, and an empty one not at all", async () => {
    await A.toggleDownload({ kind: "playlist", playlist: { id: 3, name: "Long" } as never });
    const add = calls.find(([c]) => c === "download_add")![1];
    expect((add.tracks as Track[]).length).toBe(699);
    calls.length = 0;
    await A.toggleDownload({ kind: "playlist", playlist: { id: 4, name: "Gone" } as never });
    expect(calls.find(([c]) => c === "download_add")).toBeUndefined();
    expect(toasts.at(-1)).toBe("Hier gibt es nichts herunterzuladen.");
  });

  it("says so when removing fails, not that a download did not start", async () => {
    await A.toggleDownload({ kind: "tracks", tracks: [track(77)] });
    failRemove = true;
    await A.toggleDownload({ kind: "tracks", tracks: [track(77)] });
    failRemove = false;
    expect(toasts.at(-1)).toBe("Der Download ließ sich nicht entfernen.");
  });

  it("drops a favorites sync that a newer one overtook, and one switched off meanwhile", async () => {
    store.set("audium.downloads", JSON.stringify({ favorites: true }));
    let release!: () => void;
    slow = new Promise((r) => (release = r));
    const old = A.syncFavorites(new Set([1, 2]));
    // Switched off while the old one waits for the server.
    store.set("audium.downloads", JSON.stringify({ favorites: false }));
    await A.syncFavorites(new Set([1, 2]));
    release();
    await old;
    slow = Promise.resolve();
    expect(calls.filter(([c, a]) => c === "download_add" && a.kind === "favorites")).toEqual([]);
  });

  it("follows the server with downloaded playlists and mixes, and lets go of one that is gone", async () => {
    sets = [
      { kind: "playlist", ref: "3", tracks: 1, done: 1, failed: 0 },
      { kind: "auto", ref: "5", tracks: 1, done: 1, failed: 0 },
      { kind: "playlist", ref: "9", tracks: 1, done: 1, failed: 0 },
    ];
    const { refreshDownloads } = await import("./downloads.svelte");
    await refreshDownloads();
    calls.length = 0;
    await A.syncSets();
    const added = calls.filter(([c]) => c === "download_add").map(([, x]) => [x.kind, x.reference, (x.tracks as Track[]).length]);
    expect(added).toEqual([
      ["playlist", "3", 699],
      ["auto", "5", 2],
    ]);
    expect(calls).toContainEqual(["download_remove", { server: "http://nas:8091", kind: "playlist", reference: "9" }]);
  });

  it("downloads a mix from its page's menu as a set of its own", () => {
    expect(A.setOf({ kind: "tracks", tracks: [track(1), track(2)], download: { kind: "auto", ref: "5", name: "Mix" } })).toEqual({
      kind: "auto",
      ref: "5",
      name: "Mix",
    });
  });

  it("stops following the server when it is away meanwhile, and deletes nothing for it", async () => {
    sets = [{ kind: "auto", ref: "5", tracks: 1, done: 1, failed: 0 }];
    const { refreshDownloads } = await import("./downloads.svelte");
    await refreshDownloads();
    const src = await import("./source.svelte");
    src.useSource({ kind: "offline", can: { ...src.ALL, edit: false } });
    calls.length = 0;
    await A.syncSets();
    expect(calls.filter(([c]) => c === "download_add" || c === "download_remove")).toEqual([]);
    src.useSource(src.serverSource);
  });
});
