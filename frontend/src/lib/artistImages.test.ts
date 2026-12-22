// The lookup of artist pictures under Schnittstellen: the lines about its progress, starting it, and
// watching a run until it is done.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, addEventListener: () => {} });

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock("./api", () => ({
  post,
  get,
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

const { POLL_MS, loadProgress, progressLines, startArtistImages, watchProgress } = await import("./artistImages");
const { setLanguage } = await import("./i18n.svelte");
const { ui } = await import("./ui.svelte");
const { ApiError } = await import("./api");

const idle = { musicbrainz_on: true, wikimedia_on: true, auto: false, running: false, found: 0, none: 0, error: 0, locked: 0, uploaded: 0, pending: 0 };

beforeEach(() => {
  post.mockReset();
  get.mockReset();
  ui.toast = null;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  setLanguage("de");
});

describe("progress", () => {
  it("says nothing while there is nothing", () => {
    expect(progressLines(idle)).toEqual([]);
  });

  it("tells what was found, what was not, what failed, what was done by hand and what is left", () => {
    const lines = progressLines({ ...idle, found: 12, none: 5, error: 2, uploaded: 3, locked: 1, pending: 4 });
    expect(lines).toEqual([
      "12 Künstler haben ein Bild von Wikimedia Commons.",
      "Für 5 Künstler gibt es kein sicheres Bild; sie werden nach sechs Monaten noch einmal geprüft.",
      "Bei 2 Künstlern ist die Suche fehlgeschlagen; sie wird wiederholt.",
      "Von Hand: 3 hochgeladen, 1 entfernt.",
      "Noch 4 Künstler offen.",
    ]);
    expect(progressLines({ ...idle, running: true, pending: 4 })).toEqual(["Läuft: noch 4 Künstler offen."]);
    setLanguage("en");
    expect(progressLines({ ...idle, found: 1 })).toEqual(["1 artists have a picture from Wikimedia Commons."]);
  });
});

describe("starting", () => {
  it("starts a run, or a full one, and says so", async () => {
    post.mockResolvedValue({ ...idle, running: true });
    expect((await startArtistImages(false))?.running).toBe(true);
    expect(post).toHaveBeenLastCalledWith("/admin/artist-images/scan", { full: false });
    expect(ui.toast?.text).toBe("Die Bildsuche läuft");
    await startArtistImages(true);
    expect(post).toHaveBeenLastCalledWith("/admin/artist-images/scan", { full: true });
    expect(ui.toast?.text).toBe("Alle Künstler werden neu geprüft");
  });

  it("says what went wrong", async () => {
    post.mockRejectedValueOnce(new ApiError(400, "bad_request", "switch on the MusicBrainz and the Wikimedia connection first"));
    expect(await startArtistImages(false)).toBeNull();
    expect(ui.toast?.text).toBe("switch on the MusicBrainz and the Wikimedia connection first");
    post.mockRejectedValueOnce(new Error("offline"));
    expect(await startArtistImages(false)).toBeNull();
    expect(ui.toast?.text).toBe("Fehlgeschlagen");
  });

  it("loads the progress from the admin interface", async () => {
    get.mockResolvedValue(idle);
    expect(await loadProgress()).toBe(idle);
    expect(get).toHaveBeenCalledWith("/admin/artist-images");
  });
});

describe("watching", () => {
  it("loads at once and goes on only while a run is on", async () => {
    const load = vi
      .fn()
      .mockResolvedValueOnce({ ...idle, running: true })
      .mockResolvedValueOnce({ ...idle, running: true })
      .mockResolvedValue(idle);
    const seen: boolean[] = [];
    const w = watchProgress((p) => seen.push(p.running), load);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([true]);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(seen).toEqual([true, true, false]);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5); // done: nothing more is asked
    expect(load).toHaveBeenCalledTimes(3);
    await w.refresh(); // a switch or a start asks again, at once
    expect(load).toHaveBeenCalledTimes(4);
    w.stop();
  });

  it("tries again later when the server does not answer, and stops for good when told to", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValue({ ...idle, running: true });
    const seen: boolean[] = [];
    const w = watchProgress((p) => seen.push(p.running), load);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(seen).toEqual([true]);
    w.stop();
    const calls = load.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 10);
    expect(load).toHaveBeenCalledTimes(calls);
  });

  it("ignores an answer that arrives after it was stopped", async () => {
    let answer: (p: typeof idle) => void = () => {};
    const load = vi.fn(() => new Promise<typeof idle>((resolve) => (answer = resolve)));
    const seen: unknown[] = [];
    const w = watchProgress((p) => seen.push(p), load);
    w.stop();
    answer({ ...idle, running: true });
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(seen).toEqual([]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
