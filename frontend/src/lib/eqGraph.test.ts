// The Web Audio path of the equalizer (eqGraph.ts), with a fake AudioContext that records the
// wiring and the values the gains glide to.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eqGraph } from "./eqGraph";
import { headroomDb } from "./equalizer";

class Param {
  value = 0;
  target: number | null = null;
  setTargetAtTime(v: number) {
    this.target = v;
  }
}

class Node {
  out = new Set<unknown>();
  constructor(public kind: string) {}
  connect<T>(n: T): T {
    this.out.add(n);
    return n;
  }
  disconnect(n: unknown) {
    if (!this.out.delete(n)) throw new Error("InvalidAccessError: not connected");
  }
}

class Gain extends Node {
  gain = new Param();
  constructor() {
    super("gain");
    this.gain.value = 1;
  }
}

class Biquad extends Node {
  type = "lowpass";
  frequency = new Param();
  Q = new Param();
  gain = new Param();
  constructor() {
    super("biquad");
  }
}

class FakeContext {
  state: "suspended" | "running" = "suspended";
  currentTime = 0;
  destination = new Node("destination");
  onstatechange: (() => void) | null = null;
  sources = new Map<unknown, Node>();
  resumes = 0;
  createGain = () => new Gain();
  createBiquadFilter = () => new Biquad();
  createMediaElementSource(el: unknown) {
    if (this.sources.has(el)) throw new Error("already connected");
    const n = new Node("source");
    this.sources.set(el, n);
    return n;
  }
  resume() {
    this.resumes++;
    return Promise.resolve();
  }
  run() {
    this.state = "running";
    this.onstatechange?.();
  }
}

const element = () => ({ volume: 1, muted: false }) as HTMLMediaElement;

/** The nodes from `from` to the destination, by kind. */
function path(from: Node, ctx: FakeContext): string[] {
  const kinds: string[] = [];
  let n: Node | undefined = from;
  while (n && n !== ctx.destination) {
    kinds.push(n.kind);
    n = [...n.out][0] as Node | undefined;
  }
  return kinds;
}

let ctx: FakeContext;
let a: HTMLMediaElement, b: HTMLMediaElement;
beforeEach(() => {
  vi.useFakeTimers();
  ctx = new FakeContext();
  a = element();
  b = element();
});
afterEach(() => vi.useRealTimers());

const make = () => eqGraph([a, b], ctx as unknown as AudioContext);

describe("eqGraph", () => {
  it("leaves the elements alone until the context runs: they play as before, never silent", () => {
    const g = make();
    expect(ctx.resumes).toBe(1);
    g.volume(a, 0.4, false);
    expect(a.volume).toBe(0.4);
    expect(ctx.sources.size).toBe(0);
  });

  it("takes both elements in once it runs, their volume moves to their gain", () => {
    const g = make();
    g.volume(a, 0.4, false);
    g.volume(b, 0.7, true);
    ctx.run();
    expect(ctx.sources.size).toBe(2);
    expect([a.volume, a.muted, b.volume, b.muted]).toEqual([1, false, 1, false]);
    const ga = [...ctx.sources.get(a)!.out][0] as Gain;
    const gb = [...ctx.sources.get(b)!.out][0] as Gain;
    expect(ga.gain.value).toBe(0.4);
    expect(gb.gain.value).toBe(0); // muted
    // Later volumes (crossfade, ReplayGain, the volume slider) glide on the gain.
    g.volume(a, 0.25, false);
    expect(ga.gain.target).toBe(0.25);
    expect(a.volume).toBe(1);
    g.wake();
    expect(ctx.sources.size).toBe(2); // not twice
  });

  it("goes through the five filters and the level while on, straight out when off", () => {
    const g = make();
    ctx.run();
    const source = ctx.sources.get(a)!;
    expect(path(source, ctx)).toEqual(["source", "gain", "gain"]);
    g.set({ on: true, gains: [6, 4, 0, 0, 0] });
    expect(path(source, ctx)).toEqual(["source", "gain", "gain", "biquad", "biquad", "biquad", "biquad", "biquad", "gain"]);
    const input = [...([...source.out][0] as Node).out][0] as Node;
    const filters: Biquad[] = [];
    for (let n = [...input.out][0] as Node; n instanceof Biquad; n = [...n.out][0] as Node) filters.push(n);
    expect(filters.map((f) => [f.type, f.frequency.value, f.gain.target])).toEqual([
      ["peaking", 60, 6],
      ["peaking", 250, 4],
      ["peaking", 1000, 0],
      ["peaking", 4000, 0],
      ["peaking", 12000, 0],
    ]);
    const level = [...filters[4].out][0] as Gain;
    expect(level.gain.target).toBeCloseTo(10 ** (headroomDb([6, 4, 0, 0, 0]) / 20), 9);

    // Off: the filters glide back to flat first, then leave the path.
    g.set({ on: false, gains: [6, 4, 0, 0, 0] });
    expect(filters.map((f) => f.gain.target)).toEqual([0, 0, 0, 0, 0]);
    expect(level.gain.target).toBe(1);
    expect(path(source, ctx)).toHaveLength(9);
    vi.advanceTimersByTime(300);
    expect(path(source, ctx)).toEqual(["source", "gain", "gain"]);
  });

  it("switched on again before it left the path, stays in it", () => {
    const g = make();
    ctx.run();
    g.set({ on: true, gains: [0, 0, 6, 0, 0] });
    g.set({ on: false, gains: [0, 0, 6, 0, 0] });
    g.set({ on: true, gains: [0, 0, 6, 0, 0] });
    vi.advanceTimersByTime(300);
    expect(path(ctx.sources.get(b)!, ctx)).toHaveLength(9);
    g.set({ on: false, gains: [0, 0, 6, 0, 0] });
    g.set({ on: false, gains: [0, 0, 6, 0, 0] });
    vi.advanceTimersByTime(300);
    expect(path(ctx.sources.get(b)!, ctx)).toHaveLength(3);
  });

  it("shows where the sound is before the filters, for the sound wave to listen at", () => {
    const g = make();
    ctx.run();
    expect(g.ctx).toBe(ctx);
    const input = g.input as unknown as Node;
    expect(ctx.sources.get(a)!.out.size).toBe(1);
    expect([...([...ctx.sources.get(a)!.out][0] as Node).out]).toContain(input);
    // A side branch on it changes nothing: the equalizer takes the sound as before.
    const side = new Node("analyser");
    input.connect(side);
    g.set({ on: true, gains: [6, 4, 0, 0, 0] });
    expect([...input.out].some((n) => n instanceof Biquad)).toBe(true);
    expect([...input.out].includes(ctx.destination)).toBe(false);
  });
});
