// The sound wave's maths and its canvas, without a browser: a fake canvas that records the bars.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BANDS, BARS, bandLevels, bandRanges, barLevel, follow, moving, smooth, SoundBars } from "./soundBars";

describe("bandRanges", () => {
  const ranges = bandRanges(1024, 48000);
  it("makes one range per band, rising, each at least one bin wide", () => {
    expect(ranges).toHaveLength(BANDS);
    ranges.forEach(([lo, hi], i) => {
      expect(hi).toBeGreaterThan(lo);
      if (i) expect(lo).toBeGreaterThanOrEqual(ranges[i - 1][0]);
    });
  });
  it("starts near 45 Hz and ends near 15 kHz", () => {
    const bin = 24000 / 1024;
    expect(ranges[0][0] * bin).toBeLessThan(60);
    expect(ranges[BANDS - 1][1] * bin).toBeGreaterThan(14000);
    expect(ranges[BANDS - 1][1] * bin).toBeLessThan(16000);
  });
  it("stays below the top of a low sample rate", () => {
    expect(bandRanges(1024, 16000)[BANDS - 1][0]).toBeLessThan(1024);
  });
});

describe("bandLevels", () => {
  it("takes the loudest bin of a band, lifts treble and stays within 0 to 1", () => {
    const ranges: [number, number][] = [
      [0, 2],
      [2, 4],
    ];
    const spectrum = [0, 128, 255, 0];
    const out = bandLevels(spectrum, ranges, new Float32Array(2));
    expect(out[0]).toBeCloseTo((128 / 255) ** 1.5 * 0.75, 5);
    expect(out[1]).toBeLessThanOrEqual(1);
    expect(out[1]).toBeGreaterThan(out[0]);
    expect(bandLevels([0, 0, 0, 0], ranges, out)[0]).toBe(0);
  });
});

describe("smooth", () => {
  it("spreads a spike over its neighbours and keeps silence silent", () => {
    const v = new Float32Array(9);
    v[4] = 1;
    smooth(v);
    expect(v[4]).toBeLessThan(1);
    expect(v[3]).toBeGreaterThan(0);
    expect(v[2]).toBeGreaterThan(0);
    expect(smooth(new Float32Array(5)).every((x) => x === 0)).toBe(true);
  });
});

describe("follow", () => {
  it("rises faster than it falls", () => {
    const up = new Float32Array([0]);
    follow(up, new Float32Array([1]), 0.05, false);
    const down = new Float32Array([1]);
    follow(down, new Float32Array([0]), 0.05, false);
    expect(up[0]).toBeGreaterThan(1 - down[0]);
  });
  it("is calmer with reduced motion", () => {
    const a = new Float32Array([0]);
    const b = new Float32Array([0]);
    follow(a, new Float32Array([1]), 0.05, false);
    follow(b, new Float32Array([1]), 0.05, true);
    expect(b[0]).toBeLessThan(a[0]);
  });
  it("reports whether anything still moves", () => {
    expect(moving(new Float32Array([0, 0.001]))).toBe(false);
    expect(moving(new Float32Array([0, 0.5]))).toBe(true);
  });
});

describe("barLevel", () => {
  it("is tallest in the middle, small at the ends and never zero", () => {
    const cur = new Float32Array(BANDS).fill(0.5);
    const mid = barLevel(cur, Math.floor(BARS / 2));
    expect(mid).toBeGreaterThan(barLevel(cur, 0));
    expect(barLevel(cur, 0)).toBeGreaterThan(0);
    expect(barLevel(new Float32Array(BANDS), 5)).toBeGreaterThan(0); // a dot at rest
  });
});

// --- the canvas -------------------------------------------------------------------------------

function fakeCanvas() {
  const calls = { strokes: 0, lines: 0, clears: 0 };
  const gradient = { addColorStop: () => {} };
  const g = {
    clearRect: () => calls.clears++,
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
    fillRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => calls.lines++,
    stroke: () => calls.strokes++,
  };
  const canvas = { width: 0, height: 0, getContext: () => g, getBoundingClientRect: () => ({ width: 200, height: 200 }) };
  return { canvas: canvas as unknown as HTMLCanvasElement, calls };
}

let frames: ((t: number) => void)[] = [];
let resized: (() => void) | null = null;
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => frames.push(fn));
  vi.stubGlobal("cancelAnimationFrame", () => (frames = []));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: () => void) {
        resized = fn;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  vi.stubGlobal("performance", { now: () => 0 });
});
afterEach(() => vi.unstubAllGlobals());

const run = (t: number) => {
  const f = frames.shift();
  f?.(t);
};

/** A graph whose analyser reports `level` in every bin; `wires` records what is connected. */
function graph(level: number) {
  const wires: string[] = [];
  const analyser = { frequencyBinCount: 64, getByteFrequencyData: (a: Uint8Array) => a.fill(level) } as Record<string, unknown>;
  return {
    wires,
    analyser,
    g: {
      ctx: { sampleRate: 48000, createAnalyser: () => analyser },
      input: { connect: () => wires.push("connect"), disconnect: () => wires.push("disconnect") },
    } as unknown as { ctx: AudioContext; input: AudioNode },
  };
}

describe("SoundBars", () => {
  it("sizes the canvas to its box times the pixel ratio and draws every bar once", () => {
    const { canvas, calls } = fakeCanvas();
    new SoundBars(canvas);
    expect([canvas.width, canvas.height]).toEqual([400, 400]);
    run(16);
    expect(calls.lines).toBe(BARS);
    expect(calls.strokes).toBe(1);
  });

  it("goes on drawing while it plays and stops when the bars have settled", () => {
    const { canvas, calls } = fakeCanvas();
    const bars = new SoundBars(canvas);
    const { g, wires, analyser } = graph(255);
    bars.connect(g);
    bars.connect(g); // twice: one analyser
    expect(wires).toEqual(["connect"]);
    expect([analyser.fftSize, analyser.minDecibels, analyser.maxDecibels]).toEqual([2048, -90, -25]);
    bars.setPlaying(true);
    for (let i = 1; i <= 5; i++) run(i * 16);
    expect(frames).toHaveLength(1); // still going
    const drawn = calls.strokes;
    bars.setPlaying(false);
    for (let i = 6; i < 400 && frames.length; i++) run(i * 50);
    expect(frames).toHaveLength(0); // settled: no more frames
    expect(calls.strokes).toBeGreaterThan(drawn);
    bars.destroy();
    expect(wires).toEqual(["connect", "disconnect"]);
  });

  it("draws nothing new while paused and still, and again after a resize", () => {
    const { canvas, calls } = fakeCanvas();
    const bars = new SoundBars(canvas);
    run(16);
    const drawn = calls.strokes;
    expect(frames).toHaveLength(0);
    resized?.();
    run(32);
    expect(calls.strokes).toBe(drawn + 1);
    bars.destroy();
    expect(frames).toHaveLength(0);
  });

  it("shows silence when there is no analyser (the cover's player cannot give one)", () => {
    const { canvas, calls } = fakeCanvas();
    const bars = new SoundBars(canvas, true);
    bars.connect(null);
    bars.setPlaying(true);
    run(16);
    expect(calls.lines).toBe(BARS);
  });
});
