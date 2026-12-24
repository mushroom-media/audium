import { beforeEach, describe, expect, it, vi } from "vitest";

const answers: Record<string, unknown> = {};
vi.mock("./api", () => ({
  get: vi.fn(async (path: string) => {
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a;
  }),
}));
vi.mock("./player.svelte", () => ({ player: { position: 0, duration: 100, current: { id: 4 }, audiobook: true, pause: vi.fn() } }));

import { book, cancelSleep, loadChapters, pickSleep } from "./book.svelte";

const chapter = { position: 0, title: "Eins", start_ms: 0, end_ms: 1000 };

beforeEach(() => {
  book.chapters = [];
  for (const k of Object.keys(answers)) delete answers[k];
  cancelSleep();
});

describe("loadChapters", () => {
  it("loads the chapters of a track", async () => {
    answers["/tracks/4/chapters"] = [chapter];
    await loadChapters(4);
    expect(book.chapters).toEqual([chapter]);
  });

  it("has none without a track or when the request fails", async () => {
    book.chapters = [chapter];
    await loadChapters(undefined);
    expect(book.chapters).toEqual([]);
    answers["/tracks/5/chapters"] = new Error("down");
    await loadChapters(5);
    expect(book.chapters).toEqual([]);
  });
});

describe("the sleep timer's select", () => {
  it("sets and cancels the timer", () => {
    vi.useFakeTimers();
    pickSleep({ currentTarget: { value: "15" } } as unknown as Event);
    expect(book.sleep).toBe("15");
    expect(book.left).toBe(15 * 60_000);
    cancelSleep();
    expect([book.sleep, book.left]).toEqual(["off", null]);
    vi.useRealTimers();
  });
});
