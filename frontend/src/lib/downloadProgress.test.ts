import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import { RING_LENGTH, RING_WIDTH, downloadIconPhase, downloadPercent, downloadPhase } from "./downloadProgress";
import DownloadIcon from "./components/DownloadIcon.svelte";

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

describe("download symbol", () => {
  it("is idle without a set, loading while tracks are open, done when all came", () => {
    expect(downloadPhase(undefined)).toBe("idle");
    expect(downloadPhase({ tracks: 4, done: 1, failed: 1 })).toBe("loading");
    expect(downloadPhase({ tracks: 4, done: 4, failed: 0 })).toBe("done");
  });

  it("goes back to the arrow when the set finished with failures", () => {
    expect(downloadPhase({ tracks: 4, done: 3, failed: 1 })).toBe("idle");
  });

  it("shows the arrow only when idle, the ring once it loads, the tick when done", () => {
    expect(downloadIconPhase("idle", 0)).toEqual({ arrow: true, ringShown: false, ring: 0, done: false });
    expect(downloadIconPhase("loading", 40)).toEqual({ arrow: false, ringShown: true, ring: 0.4, done: false });
    expect(downloadIconPhase("done", 100)).toEqual({ arrow: false, ringShown: true, ring: 1, done: true });
  });

  it("keeps the ring inside 0..1", () => {
    expect(downloadIconPhase("loading", -5).ring).toBe(0);
    expect(downloadIconPhase("loading", 250).ring).toBe(1);
  });

  const html = (phase: "idle" | "loading" | "done", percent = 0) => render(DownloadIcon, { props: { phase, percent } }).body;

  it("draws the arrow and an empty tick when idle", () => {
    const body = html("idle");
    expect(body).toContain("opacity: 1; transition: opacity 0.2s 0.2s");
    expect(body).toContain('stroke-dashoffset="16"');
  });

  it("draws the ring as far as the download is and hides the arrow", () => {
    const body = html("loading", 25);
    expect(body).toContain(`stroke-dashoffset="${RING_LENGTH * 0.75}"`);
    expect(body).toContain("opacity: 0; transition: opacity 0.2s 0s");
  });

  it("draws the circle and the ring with the same line width", () => {
    const body = html("loading", 50);
    expect(body.match(new RegExp(`stroke-width="${RING_WIDTH}"`, "g"))).toHaveLength(3); // circle, ring and tick
  });

  it("draws the tick and the full ring when done", () => {
    const body = html("done", 100);
    expect(body).toContain('stroke-dashoffset="0"');
    expect(body).toContain("var(--accent)");
  });
});
