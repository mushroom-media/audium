import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

const get = vi.fn();
vi.mock("./api", () => ({ get: (...args: unknown[]) => get(...args) }));

const { PLAYLIST_PLAY_LIMIT, tracksOf } = await import("./menuTracks");

const track = (id: number) => ({ id, title: `T${id}` }) as Track;
const item = (id: number, available = true) => ({ item_id: id, available, track: track(id) });

beforeEach(() => get.mockReset());

describe("tracksOf", () => {
  it("returns the tracks of a track menu as they are", async () => {
    const tracks = [track(1), track(2)];
    expect(await tracksOf({ kind: "tracks", tracks })).toBe(tracks);
    expect(get).not.toHaveBeenCalled();
  });

  it("loads the tracks of an album", async () => {
    get.mockResolvedValueOnce({ tracks: [track(7), track(8)] });
    const album = { id: 3 } as never;
    expect((await tracksOf({ kind: "album", album })).map((t) => t.id)).toEqual([7, 8]);
    expect(get).toHaveBeenCalledWith("/albums/3");
  });

  it("loads a playlist page by page and leaves out tracks that are missing", async () => {
    get
      .mockResolvedValueOnce({ items: [item(1), item(2, false)], total: 3 })
      .mockResolvedValueOnce({ items: [item(3)], total: 3 });
    const playlist = { id: 5, name: "P", cover: null, cover_preset: null };
    expect((await tracksOf({ kind: "playlist", playlist })).map((t) => t.id)).toEqual([1, 3]);
    expect(get).toHaveBeenNthCalledWith(1, "/playlists/5/items", { offset: 0, limit: 1000 });
    expect(get).toHaveBeenNthCalledWith(2, "/playlists/5/items", { offset: 2, limit: 1000 });
  });

  it("stops at the play limit of long playlists", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => item(from + i));
    get.mockResolvedValueOnce({ items: page(0, 1000), total: 20000 }).mockResolvedValueOnce({ items: page(1000, 1000), total: 20000 });
    const playlist = { id: 9, name: "P", cover: null, cover_preset: null };
    expect(await tracksOf({ kind: "playlist", playlist })).toHaveLength(PLAYLIST_PLAY_LIMIT);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("stops when the server sends an empty page", async () => {
    get.mockResolvedValueOnce({ items: [], total: 50 });
    const playlist = { id: 9, name: "P", cover: null, cover_preset: null };
    expect(await tracksOf({ kind: "playlist", playlist })).toEqual([]);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("has no tracks for an artist (their menu plays a pool)", async () => {
    expect(await tracksOf({ kind: "artist", artist: { id: 1, name: "A" } as never })).toEqual([]);
  });
});
