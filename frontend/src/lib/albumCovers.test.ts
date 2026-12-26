// The helpers of the album cover scan card: the lines it shows, the status words, the calls and the watching.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const api = await import("./api");
const lib = await import("./albumCovers");
const { setLanguage } = await import("./i18n.svelte");

const progress = (over: Partial<import("./api").AlbumCoversProgress> = {}): import("./api").AlbumCoversProgress => ({
  on: true,
  auto: false,
  running: false,
  missing: 3,
  pending: 0,
  total: 0,
  checked: 0,
  found: 0,
  none: 0,
  error: 0,
  ...over,
});
const album = (over: Partial<import("./api").AlbumCoverMissing>): import("./api").AlbumCoverMissing => ({
  id: 1,
  title: "A",
  artist: "B",
  status: null,
  reason: null,
  locked: false,
  ...over,
});

afterEach(() => {
  setLanguage("de");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("album cover scan texts", () => {
  it("has no line without a run", () => {
    expect(lib.runLine(progress())).toBeNull();
  });

  it("tells the run in progress and the last one, in both languages", () => {
    const p = progress({ running: true, total: 910, checked: 240, found: 198, none: 31, error: 11 });
    expect(lib.runLine(p)).toBe("Suche läuft: 240 von 910 Alben geprüft · 198 gefunden · 31 kein sicherer Treffer · 11 Fehler");
    expect(lib.runLine({ ...p, running: false })).toContain("Zuletzt: 240 von 910");
    setLanguage("en");
    expect(lib.runLine(p)).toBe("Search running: 240 of 910 albums checked · 198 found · 31 no sure match · 11 errors");
  });

  it("names the state of an album in words", () => {
    expect(lib.statusText(album({}))).toBe("Noch nicht gesucht");
    expect(lib.statusText(album({ status: "found" }))).toBe("Gefunden");
    expect(lib.statusText(album({ status: "error" }))).toBe("Fehler, wird wiederholt");
    expect(lib.statusText(album({ status: "none", reason: "ambiguous" }))).toBe("Kein sicherer Treffer: mehrdeutig");
    expect(lib.statusText(album({ status: "none", reason: "no_image" }))).toContain("kein Bild vorhanden");
    expect(lib.statusText(album({ status: "none", reason: "unusable" }))).toContain("nicht brauchbar");
    expect(lib.statusText(album({ status: "none", reason: null }))).toContain("keine MusicBrainz-ID");
    expect(lib.statusText(album({ status: "none", locked: true }))).toBe("Cover entfernt, wird nicht mehr gesucht");
  });
});

describe("album cover scan calls", () => {
  it("starts and cancels a run and says so", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue(progress({ running: true }));
    expect((await lib.startAlbumCovers(true))?.running).toBe(true);
    expect(post).toHaveBeenCalledWith("/admin/album-covers/scan", { full: true });
    await lib.startAlbumCovers(false);
    await lib.cancelAlbumCovers();
    expect(post).toHaveBeenLastCalledWith("/admin/album-covers/cancel", undefined);
  });

  it("reports a refusal instead of throwing", async () => {
    vi.spyOn(api, "post").mockRejectedValue(new api.ApiError(400, "bad_request", "switch on first"));
    expect(await lib.startAlbumCovers(false)).toBeNull();
    vi.spyOn(api, "post").mockRejectedValue(new Error("x"));
    expect(await lib.cancelAlbumCovers()).toBeNull();
  });

  it("loads the list and the progress from the server", async () => {
    const get = vi.spyOn(api, "get").mockResolvedValue({ total: 0, items: [] });
    await lib.loadMissing(100, 50);
    expect(get).toHaveBeenCalledWith("/admin/album-covers/missing", { offset: 100, limit: 50 });
    await lib.loadProgress();
    expect(get).toHaveBeenLastCalledWith("/admin/album-covers");
  });
});

describe("watching a run", () => {
  it("looks again while it runs, then stops by itself, and can be stopped", async () => {
    vi.useFakeTimers();
    const answers = [progress({ running: true }), progress({ running: true }), progress()];
    const load = vi.fn(async () => answers.shift()!);
    const seen: boolean[] = [];
    const w = lib.watchProgress((p) => seen.push(p.running), load, 1000);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(seen).toEqual([true, true, false]);
    expect(load).toHaveBeenCalledTimes(3);
    await w.refresh();
    w.stop();
    await w.refresh();
  });

  it("tries again later when the server does not answer", async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(progress());
    const seen: number[] = [];
    const w = lib.watchProgress((p) => seen.push(p.missing), load, 1000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen).toEqual([3]);
    w.stop();
  });
});

describe("album cover scan list and bar", () => {
  it("measures the bar, and says when it has no size yet", () => {
    expect(lib.percentOf(progress())).toBe(0);
    expect(lib.percentOf(progress({ total: 1310, checked: 240 }))).toBe(18);
    expect(lib.percentOf(progress({ total: 10, checked: 30 }))).toBe(100);
    expect(lib.unknownSize(null)).toBe(false);
    expect(lib.unknownSize(progress({ running: true }))).toBe(true);
    expect(lib.unknownSize(progress({ running: true, total: 5 }))).toBe(false);
    expect(lib.unknownSize(progress({ total: 0 }))).toBe(false);
  });

  it("reloads the list while a run goes on, after it, and when it was never loaded", () => {
    expect(lib.needsReload(true, true, true)).toBe(true);
    expect(lib.needsReload(false, true, true)).toBe(true);
    expect(lib.needsReload(false, false, false)).toBe(true);
    expect(lib.needsReload(false, false, true)).toBe(false);
  });

  it("appends the next page, or keeps the list when the server does not answer", async () => {
    const first = album({ id: 1 });
    const load = vi.fn(async () => ({ total: 5, items: [album({ id: 2 })] }));
    expect(await lib.nextList([first], load)).toEqual({ items: [first, album({ id: 2 })], total: 5 });
    expect(load).toHaveBeenCalledWith(1);
    expect(await lib.nextList([], async () => Promise.reject(new Error("busy")))).toBeNull();
  });
});
