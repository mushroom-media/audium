import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { get: string[]; put: [string, unknown][]; played: unknown[]; seeks: number[] } = { get: [], put: [], played: [], seeks: [] };
const fake = vi.hoisted(() => ({ audiobook: true, current: { id: 7 } as { id: number } | null, position: 12.4, duration: 600 }));

vi.mock("./api", () => ({
  get: vi.fn(async (path: string) => {
    calls.get.push(path);
    return { id: 3, title: "Buch", tracks: [{ id: 6 }, { id: 7 }, { id: 8 }] };
  }),
  put: vi.fn((path: string, body: unknown) => {
    calls.put.push([path, body]);
    return Promise.resolve({});
  }),
}));
vi.mock("./player.svelte", () => ({
  player: {
    get audiobook() {
      return fake.audiobook;
    },
    get current() {
      return fake.current;
    },
    get position() {
      return fake.position;
    },
    get duration() {
      return fake.duration;
    },
    playTracks: (...a: unknown[]) => calls.played.push(a),
    seek: (s: number) => calls.seeks.push(s),
  },
}));

import * as B from "./audiobook";

const chapters: B.Chapter[] = [
  { position: 0, title: "Eins", start_ms: 0, end_ms: 100_000 },
  { position: 1, title: "Zwei", start_ms: 100_000, end_ms: 300_000 },
  { position: 2, title: "Drei", start_ms: 300_000, end_ms: 600_000 },
];

beforeEach(() => {
  calls.get = [];
  calls.put = [];
  calls.played = [];
  calls.seeks = [];
  fake.audiobook = true;
  fake.current = { id: 7 };
});

describe("skipping", () => {
  it("moves by 30 seconds and stays inside the track", () => {
    expect(B.skipTarget(100, B.SKIP_SECONDS, 600)).toBe(130);
    expect(B.skipTarget(100, -B.SKIP_SECONDS, 600)).toBe(70);
    expect(B.skipTarget(10, -30, 600)).toBe(0);
    expect(B.skipTarget(590, 30, 600)).toBe(600);
    expect(B.skipTarget(5, 30, 0)).toBe(35); // length not known yet
  });

  it("seeks the player from where it is", () => {
    B.skipBy(30)();
    B.skipBy(-30)();
    expect(calls.seeks).toEqual([42.4, 0]);
  });
});

describe("chapters", () => {
  it("finds the chapter at a place and where it ends", () => {
    expect(B.chapterIndex(chapters, 0)).toBe(0);
    expect(B.chapterIndex(chapters, 99.9)).toBe(0);
    expect(B.chapterIndex(chapters, 100)).toBe(1);
    expect(B.chapterIndex(chapters, 599)).toBe(2);
    expect(B.chapterIndex([], 5)).toBe(-1);
    expect(B.chapterEnd(chapters, 150)).toBe(300);
    expect(B.chapterEnd([], 150)).toBeNull();
  });

  it("marks where the later chapters begin", () => {
    const [first, second] = B.chapterMarks(chapters, 600);
    expect([first.toFixed(2), second]).toEqual(["16.67", 50]);
    expect(B.chapterMarks(chapters, 0)).toEqual([]);
  });
});

describe("the pages", () => {
  it("knows books, progress and the start page's filter", () => {
    expect(B.isBook({ kind: "audiobook" })).toBe(true);
    expect(B.isBook({ kind: "music" })).toBe(false);
    expect(B.isBook(undefined)).toBe(false);
    expect(B.progressPercent(150, 600)).toBe(25);
    expect(B.progressPercent(900, 600)).toBe(100);
    expect(B.progressPercent(5, 0)).toBe(0);
    expect(B.kindQuery("all")).toEqual({});
    expect(B.kindQuery("audiobook")).toEqual({ kind: "audiobook" });
  });

  it("continues a book in its track at the saved place", async () => {
    const item = { album: { id: 3, title: "Buch" }, track_id: 7, position_ms: 61_500, updated_at: 1 } as B.ContinueItem;
    B.resumeOf(item)();
    await vi.waitFor(() => expect(calls.seeks).toEqual([61.5]));
    expect(calls.get).toEqual(["/albums/3"]);
    const [tracks, index, shuffle, source] = calls.played[0] as [unknown[], number, boolean, { audiobook: boolean; ref: string }];
    expect([tracks.length, index, shuffle, source.audiobook, source.ref]).toEqual([3, 1, false, true, "album:3"]);
  });
});

describe("saving the place", () => {
  it("saves the place of a book, in milliseconds", async () => {
    await B.savePlace();
    expect(calls.put).toEqual([["/tracks/7/progress", { position_ms: 12400 }]]);
  });

  it("saves nothing for music or without a track", () => {
    fake.audiobook = false;
    expect(B.savePlace()).toBeUndefined();
    fake.audiobook = true;
    fake.current = null;
    expect(B.savePlace()).toBeUndefined();
    expect(calls.put).toEqual([]);
  });
});
