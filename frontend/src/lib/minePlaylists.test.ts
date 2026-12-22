import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
vi.mock("./api", () => ({ get: (...args: unknown[]) => get(...args) }));
vi.mock("./devices.svelte", () => ({ deviceParams: () => ({}), unwireDevices: () => {}, wireDevices: () => {} }));
vi.mock("./tabs.svelte", () => ({ onRole: () => {}, ready: () => true }));
vi.mock("./ui.svelte", () => ({ ui: {} }));
vi.mock("./source.svelte", () => ({ can: () => false }));

const { editable, forgetPlaylists, hasFixedTracks, loadMine, loadPlaylists, mine } = await import("./mine.svelte");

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

describe("loading right after the login", () => {
  const answer = (path: string) => (path === "/playlists" ? [{ id: 1, kind: "manual", role: "owner" }] : { ids: [7] });

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tries again when the first request fails, so the context menu is not left without playlists", async () => {
    let playlistRequests = 0;
    get.mockImplementation(async (path: string) => {
      if (path === "/playlists" && ++playlistRequests === 1) throw new Error("starting");
      return answer(path);
    });
    const loaded = loadMine();
    await vi.runAllTimersAsync();
    await loaded;
    expect(mine.playlists).toEqual([{ id: 1, kind: "manual", role: "owner" }]);
    expect(mine.favoriteTracks.has(7)).toBe(true);
  });

  it("gives up after a few tries and says why", async () => {
    get.mockRejectedValue(new Error("down"));
    const loaded = loadMine().catch((e) => e);
    await vi.runAllTimersAsync();
    expect(String(await loaded)).toContain("down");
    expect(get.mock.calls.filter(([path]) => path === "/playlists")).toHaveLength(4);
  });

  it("stops trying when the user logs out meanwhile", async () => {
    get.mockRejectedValue(new Error("down"));
    const loaded = loadMine();
    await vi.advanceTimersByTimeAsync(0);
    forgetPlaylists();
    await vi.runAllTimersAsync();
    await loaded;
    expect(get.mock.calls.filter(([path]) => path === "/playlists")).toHaveLength(1);
    expect(mine.playlists).toEqual([]);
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
  it("are smart playlists, Rewinds and the Mix der Woche", () => {
    expect(["smart", "rewind", "weekly_mix"].map((kind) => hasFixedTracks({ kind }))).toEqual([true, true, true]);
    expect(["manual", "frozen_auto"].map((kind) => hasFixedTracks({ kind }))).toEqual([false, false]);
  });

  it("leave a Rewind and the Mix der Woche out of the playlists tracks can be added to", async () => {
    get.mockResolvedValueOnce([
      { id: 1, kind: "manual", role: "owner" },
      { id: 2, kind: "rewind", role: "owner" },
      { id: 3, kind: "manual", role: "viewer" },
      { id: 4, kind: "weekly_mix", role: "owner" },
    ]);
    await loadPlaylists();
    expect(editable().map((p) => p.id)).toEqual([1]);
  });
});
