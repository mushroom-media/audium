import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.fn();
const post = vi.fn();
const put = vi.fn();
const del = vi.fn();
const choiceDialog = vi.fn();
const toast = vi.fn();
vi.mock("./api", () => ({
  get: (...args: unknown[]) => get(...args),
  post: (...args: unknown[]) => post(...args),
  put: (...args: unknown[]) => put(...args),
  del: (...args: unknown[]) => del(...args),
}));
vi.mock("./devices.svelte", () => ({ deviceParams: () => ({}), unwireDevices: () => {}, wireDevices: () => {} }));
vi.mock("./tabs.svelte", () => ({ onRole: () => {}, ready: () => true }));
vi.mock("./ui.svelte", () => ({
  ui: {},
  choiceDialog: (...args: unknown[]) => choiceDialog(...args),
  toast: (...args: unknown[]) => toast(...args),
}));
vi.mock("./source.svelte", () => ({ can: () => false }));

const { addToPlaylist, addToPlaylistAndSay, toggleMixSaved, editable, forgetPlaylists, hasFixedTracks, isListed, loadMine, loadPlaylists, mine, setMixSaved } =
  await import("./mine.svelte");

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  put.mockReset();
  del.mockReset();
  choiceDialog.mockReset();
  toast.mockReset();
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

describe("the Mix der Woche in the playlist list", () => {
  const mix = (saved: boolean) => ({ id: 9, kind: "weekly_mix", role: "owner", saved });

  it("is kept out of the list until it is hearted, but stays known for Entdecken", async () => {
    get.mockResolvedValueOnce([{ id: 1, kind: "manual", role: "owner" }, mix(false)]);
    await loadPlaylists();
    expect(mine.playlists.map((p) => p.id)).toEqual([1]);
    expect(mine.weeklyMix?.id).toBe(9);
  });

  it("joins the list once hearted", async () => {
    get.mockResolvedValueOnce([{ id: 1, kind: "manual", role: "owner" }, mix(true)]);
    await loadPlaylists();
    expect(mine.playlists.map((p) => p.id)).toEqual([1, 9]);
    expect(isListed({ kind: "weekly_mix" })).toBe(false);
    expect(isListed({ kind: "rewind" })).toBe(true);
  });

  it("is hearted and un-hearted on the server, then the list loads again", async () => {
    get.mockResolvedValue([mix(true)]);
    await setMixSaved(9, true);
    expect(put).toHaveBeenCalledWith("/playlists/9/saved");
    await setMixSaved(9, false);
    expect(del).toHaveBeenCalledWith("/playlists/9/saved");
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("is forgotten on logout", async () => {
    get.mockResolvedValueOnce([mix(false)]);
    await loadPlaylists();
    forgetPlaylists();
    expect(mine.weeklyMix).toBeNull();
  });
});

describe("adding tracks to a playlist", () => {
  it("goes straight ahead when none is in the playlist yet", async () => {
    post.mockResolvedValueOnce({ track_ids: [] });
    expect(await addToPlaylist(5, [1, 2], "Mix")).toBe("added");
    expect(choiceDialog).not.toHaveBeenCalled();
    expect(post).toHaveBeenLastCalledWith("/playlists/5/items", { track_ids: [1, 2], duplicates: "allow" });
  });

  it("asks about duplicates and adds them again on purpose", async () => {
    post.mockResolvedValueOnce({ track_ids: [2] });
    choiceDialog.mockResolvedValueOnce("confirm");
    expect(await addToPlaylist(5, [1, 2], "Mix")).toBe("added");
    expect(choiceDialog.mock.calls[0][1]).toContain("1 von 2");
    expect(post).toHaveBeenLastCalledWith("/playlists/5/items", { track_ids: [1, 2], duplicates: "allow" });
  });

  it("skips the duplicates when asked to", async () => {
    post.mockResolvedValueOnce({ track_ids: [2] });
    choiceDialog.mockResolvedValueOnce("alt");
    expect(await addToPlaylist(5, [1, 2], "Mix")).toBe("added");
    expect(post).toHaveBeenLastCalledWith("/playlists/5/items", { track_ids: [1, 2], duplicates: "skip" });
  });

  it("adds nothing when all are duplicates and they are skipped", async () => {
    post.mockResolvedValueOnce({ track_ids: [1] });
    choiceDialog.mockResolvedValueOnce("alt");
    expect(await addToPlaylist(5, [1], "Mix")).toBe("none");
    expect(choiceDialog.mock.calls[0][1]).toContain("Dieser Titel");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("adds nothing when the question is cancelled", async () => {
    post.mockResolvedValueOnce({ track_ids: [1] });
    choiceDialog.mockResolvedValueOnce(null);
    expect(await addToPlaylist(5, [1, 2], "Mix")).toBe("cancelled");
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe("what the user hears after adding", () => {
  it("says what was added, or that all were in it already, and nothing when cancelled", async () => {
    post.mockResolvedValueOnce({ track_ids: [] }).mockResolvedValueOnce({});
    await addToPlaylistAndSay(5, "Mix", [1]);
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining("hinzugefügt"));

    post.mockResolvedValueOnce({ track_ids: [1] });
    choiceDialog.mockResolvedValueOnce("alt");
    await addToPlaylistAndSay(5, "Mix", [1]);
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining("schon in"));

    toast.mockClear();
    post.mockResolvedValueOnce({ track_ids: [1] });
    choiceDialog.mockResolvedValueOnce(null);
    await addToPlaylistAndSay(5, "Mix", [1]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("flips the heart of the Mix der Woche, and says so when that fails", async () => {
    get.mockResolvedValue([]);
    await toggleMixSaved({ id: 9, saved: false });
    expect(put).toHaveBeenCalledWith("/playlists/9/saved");
    await toggleMixSaved({ id: 9, saved: true });
    expect(del).toHaveBeenCalledWith("/playlists/9/saved");
    put.mockRejectedValueOnce(new Error("offline"));
    await toggleMixSaved({ id: 9 });
    expect(toast).toHaveBeenCalledWith("Fehlgeschlagen");
  });
});
