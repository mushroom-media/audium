// The play buttons of audium's playlists and of the favourites (playPlaylist.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const playTracks = vi.fn();
vi.mock("./api", () => ({ get: (...args: unknown[]) => get(...args) }));
vi.mock("./menuTracks", () => ({ tracksOf: vi.fn() }));
vi.mock("./player.svelte", () => ({ player: { playTracks: (...args: unknown[]) => playTracks(...args) } }));

const { playAuto, playFavorites } = await import("./playPlaylist");

beforeEach(() => {
  get.mockReset();
  playTracks.mockReset();
});

describe("playAuto", () => {
  it("plays the tracks there are, leaving out the entries the library lacks", async () => {
    get.mockResolvedValueOnce({ items: [{ track: { id: 1 } }, { track: null }, { track: { id: 2 } }] });
    expect(await playAuto(7, "Zuhause")).toBe(true);
    expect(get).toHaveBeenCalledWith("/autoplaylists/7/items", { limit: 1000 });
    expect(playTracks).toHaveBeenCalledWith([{ id: 1 }, { id: 2 }], null, null, {
      kind: "Playlist",
      name: "Zuhause",
      path: "/discover/7",
      ref: "auto:7",
    });
  });

  it("plays nothing when there is no track", async () => {
    get.mockResolvedValueOnce({ items: [{ track: null }] });
    expect(await playAuto(7, "Zuhause")).toBe(false);
    expect(playTracks).not.toHaveBeenCalled();
  });
});

describe("playFavorites", () => {
  it("plays the favourite songs", async () => {
    get.mockResolvedValueOnce({ items: [{ id: 3 }] });
    expect(await playFavorites()).toBe(true);
    expect(playTracks).toHaveBeenCalledWith([{ id: 3 }], null, null, { kind: "Playlist", name: "Lieblingssongs", path: "/favorites", ref: "favorites" });
  });

  it("plays nothing without any", async () => {
    get.mockResolvedValueOnce({ items: [] });
    expect(await playFavorites()).toBe(false);
    expect(playTracks).not.toHaveBeenCalled();
  });
});
