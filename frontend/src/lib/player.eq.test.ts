// The equalizer in the browser: the player's elements go through Web Audio (eqGraph.ts) only once
// it is switched on; their volume (with ReplayGain and the crossfade) then moves to a gain.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  /** The player's two (the first one only tested which formats play). */
  static get two() {
    return FakeAudio.all.slice(-2);
  }
  preload = "";
  crossOrigin: string | null = null;
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = NaN;
  paused = true;
  error: { code: number } | null = null;
  src = "";
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  play() {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  removeAttribute() {}
  load() {}
  canPlayType() {
    return "probably";
  }
}

class Param {
  value = 1;
  target: number | null = null;
  setTargetAtTime(v: number) {
    this.target = v;
  }
}
const node = () => ({ connect: <T>(n: T) => n, disconnect: () => {}, gain: new Param(), frequency: new Param(), Q: new Param(), type: "" });
const contexts: FakeContext[] = [];
class FakeContext {
  state = "running";
  currentTime = 0;
  destination = node();
  onstatechange: (() => void) | null = null;
  gains: ReturnType<typeof node>[] = [];
  filters: ReturnType<typeof node>[] = [];
  sources: unknown[] = [];
  constructor() {
    contexts.push(this);
  }
  createGain = () => {
    const g = node();
    this.gains.push(g);
    return g;
  };
  createBiquadFilter = () => {
    const f = node();
    this.filters.push(f);
    return f;
  };
  createMediaElementSource = (el: unknown) => {
    this.sources.push(el);
    return node();
  };
  resume = () => Promise.resolve();
}

const storage = new Map<string, string>();
vi.stubGlobal("Audio", FakeAudio);
vi.stubGlobal("AudioContext", FakeContext);
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140", maxTouchPoints: 0 });
vi.stubGlobal("MediaError", { MEDIA_ERR_NETWORK: 2 });
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
});
vi.stubGlobal(
  "document",
  Object.assign(new EventTarget(), { visibilityState: "visible", createElement: () => new FakeAudio(), documentElement: { lang: "" } }),
);
const listeners: Record<string, (e: { key: string }) => void> = {};
vi.stubGlobal("addEventListener", (type: string, fn: (e: { key: string }) => void) => (listeners[type] = fn));
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })));

const track = (id: number): Track =>
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 300_000, codec: "mp3", bitrate: 320 }) as unknown as Track;

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});

describe("the equalizer in the browser", () => {
  it("is off at first: the elements play as always, nothing goes through Web Audio", () => {
    expect(player.eqAvailable).toBe(true);
    expect(player.eq).toEqual({ on: false, gains: [0, 0, 0, 0, 0] });
    player.playTracks([track(1), track(2)], 0, false, null);
    player.setVolume(0.5);
    expect(contexts).toHaveLength(0);
    expect(FakeAudio.two.some((a) => a.volume === 0.5)).toBe(true);
    // Fetched with CORS all the same, so switching it on later needs no reload.
    expect(FakeAudio.two.map((a) => a.crossOrigin)).toEqual(["anonymous", "anonymous"]);
  });

  it("switched on, takes the elements in, keeps their volume on a gain and is saved for this device", () => {
    player.setEqualizer({ on: true, gains: [6, 4, 0, 0, 0] });
    expect(contexts).toHaveLength(1);
    const ctx = contexts[0];
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.filters.map((f) => f.gain.target)).toEqual([6, 4, 0, 0, 0]);
    expect(FakeAudio.two.map((a) => a.volume)).toEqual([1, 1]);
    player.setVolume(0.3);
    expect(ctx.gains.some((g) => g.gain.target === 0.3)).toBe(true);
    expect(JSON.parse(storage.get("audium.equalizer")!)).toEqual({ on: true, gains: [6, 4, 0, 0, 0] });
  });

  it("changes at once, and with another tab's change too", () => {
    const ctx = contexts[0];
    player.setEqualizer({ on: true, gains: [0, 0, 0, 3, 6] });
    expect(ctx.filters.map((f) => f.gain.target)).toEqual([0, 0, 0, 3, 6]);
    storage.set("audium.equalizer", JSON.stringify({ on: false, gains: [0, 0, 0, 3, 6] }));
    listeners.storage({ key: "audium.equalizer" });
    expect(player.eq.on).toBe(false);
    expect(ctx.filters.map((f) => f.gain.target)).toEqual([0, 0, 0, 0, 0]);
    expect(contexts).toHaveLength(1);
  });
});
