import { describe, expect, it } from "vitest";
import type { Playlist } from "./api";
import { featuredRewind, isNewRewind } from "./rewindFeature";

const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const rewind = (created: number, more: Partial<Playlist> = {}) => ({ id: 1, kind: "rewind", role: "owner", created_at: created, ...more }) as Playlist;

describe("the featured Rewind", () => {
  const made = rewind(day(2026, 12, 6));

  it("is featured from the day it was made until the end of 15 January", () => {
    expect(featuredRewind([made], day(2026, 12, 6))).toBe(made);
    expect(featuredRewind([made], day(2027, 1, 15, 23))).toBe(made);
    expect(featuredRewind([made], day(2027, 1, 16, 0))).toBeNull();
  });

  it("made only in January, is featured until the same day", () => {
    const late = rewind(day(2027, 1, 3));
    expect(featuredRewind([late], day(2027, 1, 15))).toBe(late);
    expect(featuredRewind([late], day(2027, 1, 16))).toBeNull();
  });

  it("is the newest of the user's own, and no other playlist", () => {
    const newer = rewind(day(2027, 1, 2), { id: 2 });
    const others = [rewind(day(2026, 12, 6), { id: 3, role: "viewer" }), rewind(day(2026, 12, 6), { id: 4, kind: "manual" })];
    expect(featuredRewind([...others, made, newer], day(2027, 1, 5))).toBe(newer);
    expect(featuredRewind(others, day(2026, 12, 7))).toBeNull();
    expect(featuredRewind([], day(2026, 12, 7))).toBeNull();
  });

  it("is new for its first week", () => {
    expect(isNewRewind(made, day(2026, 12, 12))).toBe(true);
    expect(isNewRewind(made, day(2026, 12, 13, 13))).toBe(false);
  });
});
