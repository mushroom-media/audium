import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("./api", () => ({ get: (...args: unknown[]) => get(...args) }));
vi.mock("./devices.svelte", () => ({ deviceParams: () => ({}), unwireDevices: () => {}, wireDevices: () => {} }));
vi.mock("./tabs.svelte", () => ({ onRole: () => {}, ready: () => true }));
vi.mock("./ui.svelte", () => ({ ui: {} }));

const { editable, forgetPlaylists, hasFixedTracks, loadPlaylists, mine } = await import("./mine.svelte");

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

describe("saved auto-playlists", () => {
  it("come with the playlists in one request and are kept apart from them", async () => {
    get.mockResolvedValueOnce([
      { id: 1, kind: "manual" },
      { kind: "subscription", key: "rule:workout", auto_id: 3, available: true },
    ]);
    await loadPlaylists();
    expect(get).toHaveBeenCalledWith("/playlists", { include: "subscriptions" });
    expect(mine.playlists).toEqual([{ id: 1, kind: "manual" }]);
    expect(mine.subscriptions.map((s) => s.key)).toEqual(["rule:workout"]);
    forgetPlaylists();
    expect(mine.subscriptions).toEqual([]);
  });
});

describe("playlists audium fills", () => {
  it("are smart playlists and Rewinds", () => {
    expect(["smart", "rewind"].map((kind) => hasFixedTracks({ kind }))).toEqual([true, true]);
    expect(["manual", "frozen_auto"].map((kind) => hasFixedTracks({ kind }))).toEqual([false, false]);
  });

  it("leave a Rewind out of the playlists tracks can be added to", async () => {
    get.mockResolvedValueOnce([
      { id: 1, kind: "manual", role: "owner" },
      { id: 2, kind: "rewind", role: "owner" },
      { id: 3, kind: "manual", role: "viewer" },
    ]);
    await loadPlaylists();
    expect(editable().map((p) => p.id)).toEqual([1]);
  });
});
