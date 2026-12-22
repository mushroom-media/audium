// Automatic downloads (autoDownloads.ts): what stays of the set at an exchange, what is asked of
// the server, that the space is never exceeded, and that own downloads are left alone.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoRow } from "./autoDownloads";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

let conn: { server: string; token: string } | null = { server: "http://nas", token: "t" };
const posts: { path: string; body: { limit_mb: number; exclude: number[] } }[] = [];
let suggestion: { id: number; size: number }[] = [];
let postFails = false;
vi.mock("./api", () => ({
  currentConnection: () => conn,
  post: (path: string, body: { limit_mb: number; exclude: number[] }) => {
    posts.push({ path, body });
    return postFails ? Promise.reject(new Error("away")) : Promise.resolve({ tracks: suggestion.map((s) => ({ ...s, title: `T${s.id}` })) });
  },
}));

const calls: { command: string; args: Record<string, unknown> }[] = [];
let gate: Promise<void> | null = null;
let autoState: { tracks: AutoRow[]; known: number[] } = { tracks: [], known: [] };
vi.mock("./downloads.svelte", () => ({
  dl: async (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "auto_state") await gate;
    return command === "auto_state" ? autoState : null;
  },
  refreshDownloads: vi.fn(() => Promise.resolve()),
}));
const sets: Record<string, unknown> = {};
vi.mock("./downloadState.svelte", () => ({ downloads: { sets } }));
let kind = "server";
vi.mock("./source.svelte", () => ({ activeSource: () => ({ kind }) }));
vi.mock("./i18n.svelte", () => ({ t: (s: string) => s }));
const downloadSet = vi.fn();
vi.mock("./downloadActions", () => ({ downloadSet }));

const A = await import("./autoDownloads");

const GB = 1e9;
const NOW = Date.UTC(2026, 11, 22);
const DAY = 24 * 3600 * 1000;
const row = (id: number, extra: Partial<AutoRow> = {}, size = 100e6): AutoRow => ({
  id,
  state: "done",
  bytes: size,
  track: { id, size } as AutoRow["track"],
  heard: false,
  owned: false,
  ...extra,
});

beforeEach(() => {
  store.clear();
  calls.length = 0;
  posts.length = 0;
  downloadSet.mockClear();
  for (const k of Object.keys(sets)) delete sets[k];
  conn = { server: "http://nas", token: "t" };
  kind = "server";
  autoState = { tracks: [], known: [] };
  suggestion = [];
  postFails = false;
  gate = null;
});

describe("what stays at an exchange", () => {
  it("makes what was heard replaceable and keeps the rest in its order", () => {
    const plan = A.planAuto([row(1), row(2, { heard: true }), row(3)], GB, true);
    expect(plan.keep.map((r) => r.id)).toEqual([1, 3]);
    expect(plan.replaceable.map((r) => r.id)).toEqual([2]);
    expect(plan.dropped).toEqual([]);
    expect(plan.free).toBe(GB - 200e6);
  });

  it("keeps what was heard when only the space changed", () => {
    expect(A.planAuto([row(1, { heard: true })], GB, false).keep.map((r) => r.id)).toEqual([1]);
  });

  it("lets go of what an own download holds too and of what failed", () => {
    const plan = A.planAuto([row(1, { owned: true }), row(2, { state: "failed", bytes: 0 }), row(3)], GB, false);
    expect(plan.keep.map((r) => r.id)).toEqual([3]);
    // An own download is not "dropped": it stays on the device and is not suggested again anyway.
    expect(plan.dropped).toEqual([2]);
  });

  it("counts a track not loaded yet with its listed size and cuts the end when the space shrinks", () => {
    const rows = [row(1), row(2), row(3, { state: "queued", bytes: 0 }), row(4)];
    const plan = A.planAuto(rows, 250e6, false);
    expect(plan.keep.map((r) => r.id)).toEqual([1, 2]);
    expect(plan.dropped).toEqual([4, 3]);
    expect(plan.free).toBe(50e6);
  });

  it("is over nothing for an empty set", () => {
    expect(A.planAuto([], GB, true)).toEqual({ keep: [], replaceable: [], dropped: [], free: GB });
  });

  it("is due after a week or when never run", () => {
    expect(A.exchangeDue(null, NOW)).toBe(true);
    expect(A.exchangeDue(NOW - 6 * DAY, NOW)).toBe(false);
    expect(A.exchangeDue(NOW - 7 * DAY, NOW)).toBe(true);
  });
});

describe("settings of this device", () => {
  it("are off with 2 GB by default and survive a broken store", () => {
    expect(A.autoSettings()).toEqual({ enabled: false, gb: 2, lastRun: null });
    store.set("audium.autoDownloads", "{no json");
    expect(A.autoSettings().enabled).toBe(false);
    A.saveAutoSettings({ enabled: true, gb: 5 });
    expect(A.autoSettings()).toEqual({ enabled: true, gb: 5, lastRun: null });
  });

  it("survive a full store", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    });
    expect(() => A.saveAutoSettings({ enabled: true })).not.toThrow();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
});

describe("filling and exchanging", () => {
  it("does nothing off the server, in a browser or logged out", async () => {
    A.saveAutoSettings({ enabled: true });
    kind = "offline";
    expect(await A.syncAutoDownloads(true, NOW)).toBe("skipped");
    kind = "server";
    conn = null;
    expect(await A.syncAutoDownloads(true, NOW)).toBe("skipped");
    conn = { server: "http://nas", token: "t" };
    vi.stubEnv("VITE_AUDIUM_APP", "");
    expect(await A.syncAutoDownloads(true, NOW)).toBe("skipped");
    vi.stubEnv("VITE_AUDIUM_APP", "1");
    expect(calls).toEqual([]);
  });

  it("removes the set when switched off, and does not ask when there is none", async () => {
    expect(await A.syncAutoDownloads(false, NOW)).toBe("off");
    expect(calls).toEqual([]);
    sets["autodl:tracks"] = { tracks: 1, done: 1, failed: 0 };
    expect(await A.syncAutoDownloads(false, NOW)).toBe("off");
    expect(calls).toEqual([{ command: "remove", args: { server: "http://nas", kind: "autodl", reference: "tracks" } }]);
  });

  it("fills an empty set up to the space with what the server suggests, excluding what the app has", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    autoState = { tracks: [], known: [7, 8] };
    suggestion = [
      { id: 1, size: 400e6 },
      { id: 2, size: 500e6 },
    ];
    expect(await A.syncAutoDownloads(false, NOW)).toBe("done");
    expect(posts).toEqual([{ path: "/discover/auto-downloads", body: { limit_mb: 1000, exclude: [7, 8] } }]);
    expect(downloadSet).toHaveBeenCalledWith(
      "autodl",
      "tracks",
      "Automatische Downloads",
      expect.arrayContaining([expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 })]),
    );
    expect(A.autoSettings().lastRun).toBe(NOW);
  });

  it("swaps what was heard, keeps the rest and asks only for the freed space", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1, lastRun: NOW - 8 * DAY });
    autoState = { tracks: [row(1), row(2, { heard: true }), row(3, { owned: true })], known: [1, 2, 3, 9] };
    suggestion = [{ id: 5, size: 900e6 }];
    expect(await A.syncAutoDownloads(false, NOW)).toBe("done");
    // 1 GB - 100 MB kept = 900 MB free; the heard track is not suggested again, and goes because
    // the server filled the space with others.
    expect(posts[0].body.limit_mb).toBe(900);
    expect([...posts[0].body.exclude].sort()).toEqual([1, 2, 3, 9]);
    const sent = downloadSet.mock.calls[0][3] as { id: number }[];
    expect(sent.map((t) => t.id)).toEqual([1, 5]);
    expect(A.autoSettings().lastRun).toBe(NOW);
  });

  it("waits for the week unless forced, and a forced run keeps the week's date", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1, lastRun: NOW - DAY });
    expect(await A.syncAutoDownloads(false, NOW)).toBe("skipped");
    expect(calls).toEqual([]);
    autoState = { tracks: [row(1, { heard: true })], known: [1] };
    suggestion = [];
    expect(await A.syncAutoDownloads(true, NOW)).toBe("done");
    // Forced: the heard track stays (only the space changed) and nothing is suggested for 900 MB.
    expect(downloadSet.mock.calls[0][3]).toHaveLength(1);
    expect(A.autoSettings().lastRun).toBe(NOW - DAY);
  });

  it("trims a set that is over a smaller space and asks only for what that frees", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    autoState = { tracks: [row(1, {}, 600e6), row(2, {}, 600e6)], known: [1, 2] };
    expect(await A.syncAutoDownloads(true, NOW)).toBe("done");
    expect(posts).toHaveLength(1);
    expect(posts[0].body.limit_mb).toBe(400);
    expect([...posts[0].body.exclude].sort()).toEqual([1, 2]);
    expect((downloadSet.mock.calls[0][3] as { id: number }[]).map((t) => t.id)).toEqual([1]);
  });

  it("asks for nothing when less than a megabyte is left", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    autoState = { tracks: [row(1, {}, 999_500_000)], known: [1] };
    expect(await A.syncAutoDownloads(true, NOW)).toBe("done");
    expect(posts).toEqual([]);
  });

  it("keeps heard tracks the server has no replacement for, as far as they fit", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    // 3 of 4 tracks heard; the server has one new track of 100 MB for 300 MB free.
    autoState = { tracks: [row(1), row(2, { heard: true }), row(3, { heard: true }), row(4, { heard: true })], known: [1, 2, 3, 4] };
    suggestion = [{ id: 5, size: 100e6 }];
    expect(await A.syncAutoDownloads(false, NOW)).toBe("done");
    expect(posts[0].body).toEqual({ limit_mb: 900, exclude: [2, 3, 4, 1] });
    // 900 MB free, 100 MB found: all three heard ones fit in the rest and stay.
    expect((downloadSet.mock.calls[0][3] as { id: number }[]).map((t) => t.id)).toEqual([1, 2, 3, 4, 5]);
    // A set that is full of heard tracks and gets nothing new stays as it is: it does not shrink.
    downloadSet.mockClear();
    suggestion = [];
    autoState = { tracks: [row(1, { heard: true }, 500e6), row(2, { heard: true }, 500e6)], known: [1, 2] };
    A.saveAutoSettings({ lastRun: null });
    await A.syncAutoDownloads(false, NOW);
    expect((downloadSet.mock.calls[0][3] as { id: number }[]).map((t) => t.id)).toEqual([1, 2]);
  });

  it("gives the server at most 50,000 ids, the set's own first", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    const known = Array.from({ length: 50_001 }, (_, i) => i + 10);
    autoState = { tracks: [row(99_999, { state: "failed", bytes: 0 })], known: [...known, 99_999] };
    await A.syncAutoDownloads(true, NOW);
    expect(posts[0].body.exclude).toHaveLength(50_000);
    expect(posts[0].body.exclude[0]).toBe(99_999);
  });

  it("removes the set when nothing is left or suggested, and leaves an empty one alone", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    autoState = { tracks: [row(1, { state: "failed", bytes: 0 })], known: [1] };
    await A.syncAutoDownloads(true, NOW);
    expect(downloadSet).not.toHaveBeenCalled();
    expect(calls.map((c) => c.command)).toEqual(["auto_state", "remove"]);
    calls.length = 0;
    autoState = { tracks: [], known: [] };
    await A.syncAutoDownloads(true, NOW);
    expect(calls.map((c) => c.command)).toEqual(["auto_state"]);
  });

  it("changes nothing and tries again later when the server cannot be asked", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    autoState = { tracks: [row(1, { heard: true })], known: [1] };
    postFails = true;
    expect(await A.syncAutoDownloads(false, NOW)).toBe("failed");
    expect(downloadSet).not.toHaveBeenCalled();
    expect(calls.map((c) => c.command)).toEqual(["auto_state"]);
    expect(A.autoSettings().lastRun).toBeNull();
  });

  it("runs one after the other: a second call waits and is not lost", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    const first = A.syncAutoDownloads(false, NOW);
    // The week's run is done by then: the second has nothing to do.
    expect(await A.syncAutoDownloads(false, NOW)).toBe("skipped");
    expect(await first).toBe("done");
    // A new space chosen during a run is made up after it.
    const running = A.syncAutoDownloads(true, NOW);
    const changed = A.applyAutoSettings({ gb: 2 });
    await Promise.all([running, changed]);
    // (Settings are read when a run starts: the first one already sees the new space.)
    expect(posts.map((p) => p.body.limit_mb)).toEqual([1000, 2000, 2000]);
  });

  it("does not let a running sync bring back what switching off removed", async () => {
    A.saveAutoSettings({ enabled: true, gb: 1 });
    sets["autodl:tracks"] = { tracks: 1, done: 1, failed: 0 };
    suggestion = [{ id: 1, size: 1e6 }];
    let release = () => {};
    gate = new Promise<void>((resolve) => (release = resolve));
    const running = A.syncAutoDownloads(true, NOW);
    await new Promise((r) => setTimeout(r, 0)); // the run waits for the app's state
    const off = A.applyAutoSettings({ enabled: false });
    release();
    expect(await off).toBe("off");
    await running;
    expect(downloadSet).toHaveBeenCalledOnce();
    expect(calls.at(-1)?.command).toBe("remove");
  });

  it("says when switching off could not remove anything (offline)", async () => {
    kind = "offline";
    expect(await A.applyAutoSettings({ enabled: false })).toBe("skipped");
  });

  it("switching on fills at once even after an earlier run, a new space is made up at once", async () => {
    A.saveAutoSettings({ lastRun: NOW - DAY, gb: 1 });
    suggestion = [{ id: 1, size: 1e6 }];
    await A.applyAutoSettings({ enabled: true });
    expect(posts.map((p) => p.body.limit_mb)).toEqual([1000]);
    posts.length = 0;
    await A.applyAutoSettings({ gb: 2 });
    expect(A.autoSettings().gb).toBe(2);
    expect(posts.map((p) => p.body.limit_mb)).toEqual([2000]);
  });
});

describe("emptying and hearing", () => {
  it("empties the set and waits for the next weekly exchange to fill it", async () => {
    expect(await A.clearAutoDownloads(NOW)).toBe(true);
    expect(calls).toEqual([{ command: "remove", args: { server: "http://nas", kind: "autodl", reference: "tracks" } }]);
    expect(A.autoSettings().lastRun).toBe(NOW);
    calls.length = 0;
    conn = null;
    expect(await A.clearAutoDownloads(NOW)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("notes a played track only while the automatic set exists", async () => {
    await A.markHeard(4);
    expect(calls).toEqual([]);
    sets["autodl:tracks"] = { tracks: 1, done: 1, failed: 0 };
    await A.markHeard(4);
    expect(calls).toEqual([{ command: "heard", args: { server: "http://nas", trackId: 4 } }]);
    conn = null;
    calls.length = 0;
    await A.markHeard(4);
    expect(calls).toEqual([]);
  });
});
