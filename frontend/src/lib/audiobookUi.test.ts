import { beforeEach, describe, expect, it, vi } from "vitest";

const saved: unknown[] = [];
const seeks: number[] = [];
vi.mock("./session.svelte", () => ({ saveSettings: vi.fn(async (c: unknown) => void saved.push(c)) }));
vi.mock("./player.svelte", () => ({ player: { seek: (s: number) => seeks.push(s) } }));

import { HOME_KINDS, booksToggle, chapterGoes, chipPicks } from "./audiobookUi";

beforeEach(() => {
  saved.length = 0;
  seeks.length = 0;
});

describe("audiobookUi", () => {
  it("a chip saves its choice in the settings", () => {
    chipPicks("audiobook")();
    chipPicks("all")();
    expect(saved).toEqual([{ home_kind: "audiobook" }, { home_kind: "all" }]);
    expect(HOME_KINDS.map((k) => k.kind)).toEqual(["all", "music", "audiobook"]);
  });

  it("a chapter seeks to where it begins", () => {
    chapterGoes({ position: 1, title: "Zwei", start_ms: 90_500, end_ms: 200_000 })();
    expect(seeks).toEqual([90.5]);
  });

  it("the checkbox shows or hides audiobooks", () => {
    booksToggle({ currentTarget: { checked: false } } as unknown as Event);
    booksToggle({ currentTarget: { checked: true } } as unknown as Event);
    expect(saved).toEqual([{ audiobooks: "off" }, { audiobooks: "on" }]);
  });
});
