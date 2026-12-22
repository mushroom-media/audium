// A skip while paused (next or previous track) starts the other track: whoever taps "next" wants
// to hear it, not to find it loaded and silent.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  static loads: string[] = [];
  preload = "";
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = NaN;
  paused = true;
  error: { code: number } | null = null;
  #src = "";
  get src() {
    return this.#src;
  }
  set src(v: string) {
    this.#src = v;
    if (v) FakeAudio.loads.push(v);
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

const storage = new Map<string, string>();
vi.stubGlobal("Audio", FakeAudio);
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
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })));

const track = (id: number): Track =>
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 300_000, codec: "mp3", bitrate: 320 }) as unknown as Track;
const PLAYLIST = Array.from({ length: 300 }, (_, i) => track(i + 1));
const SOURCE = { kind: "Playlist", name: "Mix", ref: "playlist:7" };

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});
beforeEach(() => {
  vi.useFakeTimers();
  player.playTracks(PLAYLIST, 5, false, SOURCE);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("a skip while paused", () => {
  it("plays the next track", () => {
    player.pause();
    player.next();
    expect(player.current?.id).toBe(7);
    expect(player.playing).toBe(true);
  });

  it("plays the previous track", () => {
    player.position = 0;
    player.pause();
    player.prev();
    expect(player.current?.id).toBe(5);
    expect(player.playing).toBe(true);
  });

  it("keeps a restart of the current track paused", () => {
    player.position = 42;
    player.pause();
    player.prev();
    expect(player.current?.id).toBe(6);
    expect(player.playing).toBe(false);
  });
});
