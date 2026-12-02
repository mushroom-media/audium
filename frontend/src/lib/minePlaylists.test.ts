import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("./api", () => ({ get: (...args: unknown[]) => get(...args) }));
vi.mock("./devices.svelte", () => ({ deviceParams: () => ({}), unwireDevices: () => {}, wireDevices: () => {} }));
vi.mock("./tabs.svelte", () => ({ onRole: () => {}, ready: () => true }));
vi.mock("./ui.svelte", () => ({ ui: {} }));

const { forgetPlaylists, loadPlaylists, mine } = await import("./mine.svelte");

beforeEach(() => {
  get.mockReset();
  forgetPlaylists();
});

describe("playlists of the start page", () => {
  it("are loaded once the answer is there", async () => {
    get.mockResolvedValueOnce([{ id: 1 }]);
    expect(mine.playlistsLoaded).toBe(false);
    await loadPlaylists();
    expect(mine.playlists).toEqual([{ id: 1 }]);
    expect(mine.playlistsLoaded).toBe(true);
  });

  it("count as loaded when the request fails, so no placeholders stay", async () => {
    get.mockRejectedValueOnce(new Error("offline"));
    await expect(loadPlaylists()).rejects.toThrow("offline");
    expect(mine.playlistsLoaded).toBe(true);
  });

  it("are forgotten on logout", async () => {
    get.mockResolvedValueOnce([{ id: 1 }]);
    await loadPlaylists();
    forgetPlaylists();
    expect(mine.playlists).toEqual([]);
    expect(mine.playlistsLoaded).toBe(false);
  });
});
