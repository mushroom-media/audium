import { describe, expect, it } from "vitest";
import { downloadPercent } from "./downloadProgress";

describe("download progress", () => {
  it("counts done and failed tracks in whole percent", () => {
    expect(downloadPercent({ tracks: 10, done: 0, failed: 0 })).toBe(0);
    expect(downloadPercent({ tracks: 10, done: 2, failed: 0 })).toBe(20);
    expect(downloadPercent({ tracks: 3, done: 1, failed: 0 })).toBe(33);
    expect(downloadPercent({ tracks: 10, done: 3, failed: 1 })).toBe(40);
  });

  it("reaches 100 only when every track is through", () => {
    expect(downloadPercent({ tracks: 1000, done: 999, failed: 0 })).toBe(99);
    expect(downloadPercent({ tracks: 10, done: 9, failed: 1 })).toBe(100);
    expect(downloadPercent({ tracks: 0, done: 0, failed: 0 })).toBe(100);
  });
});
