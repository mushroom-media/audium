import { describe, expect, it } from "vitest";
import { homeBooks, type BookInfo } from "./homeBooks";

const item = { album: { id: 1 }, track_id: 1, position_ms: 1, updated_at: 1 } as BookInfo["started"][number];
const books: BookInfo = { total: 3, started: [item] };
const none: BookInfo = { total: 0, started: [] };

describe("homeBooks", () => {
  it("leaves the page as it was when the user hides audiobooks", () => {
    expect(homeBooks(false, "audiobook", books, false)).toEqual({ ready: true, kind: "all", chips: false, started: false, music: true });
  });

  it("waits for the answer, but not longer than the wait", () => {
    expect(homeBooks(true, "all", null, false).ready).toBe(false);
    expect(homeBooks(true, "all", null, true).ready).toBe(true);
    expect(homeBooks(true, "all", books, false).ready).toBe(true);
  });

  it("shows the chips and Weiterhören when there are books", () => {
    expect(homeBooks(true, "all", books, false)).toEqual({ ready: true, kind: "all", chips: true, started: true, music: true });
  });

  it("shows only books on Hörbücher and no Weiterhören on Musik", () => {
    expect(homeBooks(true, "audiobook", books, false)).toMatchObject({ kind: "audiobook", started: true, music: false });
    expect(homeBooks(true, "music", books, false)).toMatchObject({ kind: "music", started: false, music: true });
  });

  it("has no chips without books, whatever was chosen", () => {
    expect(homeBooks(true, "audiobook", none, false)).toEqual({ ready: true, kind: "all", chips: false, started: false, music: true });
    expect(homeBooks(true, "all", { total: 2, started: [] }, false).started).toBe(false);
  });
});
