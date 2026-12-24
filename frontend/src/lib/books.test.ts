import { beforeEach, describe, expect, it, vi } from "vitest";

const answers: Record<string, unknown> = {};
const asked: [string, unknown][] = [];
vi.mock("./api", () => ({
  get: vi.fn(async (path: string, params?: Record<string, unknown>) => {
    asked.push([path, params]);
    const a = answers[path];
    if (a instanceof Error) throw a;
    return a;
  }),
}));

import { Books, BOOKS_PAGE } from "./books.svelte";

const book = (id: number) => ({ id, title: `Buch ${id}` });

beforeEach(() => {
  asked.length = 0;
  for (const k of Object.keys(answers)) delete answers[k];
});

describe("Books", () => {
  it("loads the books a page at a time", async () => {
    const books = new Books();
    answers["/albums"] = { items: [book(1), book(2)], total: 3, next_cursor: null };
    await books.loadMore();
    expect(books.items.map((b) => b.id)).toEqual([1, 2]);
    expect(books.more).toBe(true);
    answers["/albums"] = { items: [book(3)], total: 3, next_cursor: null };
    await books.loadMore();
    expect(books.items.map((b) => b.id)).toEqual([1, 2, 3]);
    expect(books.more).toBe(false);
    expect(asked[1]).toEqual(["/albums", { kind: "audiobook", sort: "title", offset: 2, limit: BOOKS_PAGE }]);
  });

  it("does not ask twice at once and says when it failed", async () => {
    const books = new Books();
    answers["/albums"] = new Error("down");
    await Promise.all([books.loadMore(), books.loadMore()]);
    expect(asked).toHaveLength(1);
    expect(books.failed).toBe(true);
    expect(books.loading).toBe(false);
  });

  it("a cancelled request is not a failure", async () => {
    const books = new Books();
    answers["/albums"] = Object.assign(new Error("cancelled"), { name: "AbortError" });
    await books.loadMore();
    expect(books.failed).toBe(false);
  });

  it("loads the started books, none when that fails", async () => {
    const books = new Books();
    expect(books.started).toBeNull();
    answers["/audiobooks/continue"] = [{ track_id: 1 }];
    await books.loadStarted();
    expect(books.started).toHaveLength(1);
    answers["/audiobooks/continue"] = new Error("x");
    await books.loadStarted();
    expect(books.started).toEqual([]);
  });
});
