// Downloading from menus and pages (downloadActions.ts): which set a menu downloads, downloading
// and removing in turn, the favorite songs kept in step with the hearts.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
const calls: [string, Record<string, unknown>][] = [];
let sets: { kind: string; ref: string; tracks: number; done: number }[] = [];
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: Record<string, unknown>) => {
      calls.push([cmd, args]);
      if (cmd === "download_add") sets.push({ kind: args.kind as string, ref: args.reference as string, tracks: (args.tracks as unknown[]).length, done: 0 });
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
  get: (path: string, params?: { ids?: number[] }) => {
    asked.push([path, params]);
    if (path === "/albums/7") return Promise.resolve({ tracks: [track(1), track(2)] });
    if (path === "/tracks/by-ids") return Promise.resolve(params!.ids!.map(track));
    return Promise.reject(new Error(path));
  },
}));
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
});
