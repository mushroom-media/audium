import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

const tracksOf = vi.fn();
const playTracks = vi.fn();
vi.mock("./menuTracks", () => ({ tracksOf: (...args: unknown[]) => tracksOf(...args) }));
vi.mock("./player.svelte", () => ({ player: { playTracks: (...args: unknown[]) => playTracks(...args) } }));

const { playPlaylist } = await import("./playPlaylist");

const playlist = { id: 5, name: "Sommer", cover: null, cover_preset: null };

beforeEach(() => {
  tracksOf.mockReset();
  playTracks.mockReset();
});

describe("playPlaylist", () => {
  it("plays the playlist's tracks from the top with the playlist as source", async () => {
    const tracks = [{ id: 1 }, { id: 2 }] as Track[];
    tracksOf.mockResolvedValueOnce(tracks);
    expect(await playPlaylist(playlist)).toBe(true);
    expect(tracksOf).toHaveBeenCalledWith({ kind: "playlist", playlist });
    expect(playTracks).toHaveBeenCalledWith(tracks, null, null, {
      kind: "Playlist",
      name: "Sommer",
      path: "/playlists/5",
      ref: "playlist:5",
    });
  });

  it("plays nothing when the playlist has no playable tracks", async () => {
    tracksOf.mockResolvedValueOnce([]);
    expect(await playPlaylist(playlist)).toBe(false);
    expect(playTracks).not.toHaveBeenCalled();
  });

  it("passes a failed load on to the caller", async () => {
    tracksOf.mockRejectedValueOnce(new Error("offline"));
    await expect(playPlaylist(playlist)).rejects.toThrow("offline");
    expect(playTracks).not.toHaveBeenCalled();
  });
});
