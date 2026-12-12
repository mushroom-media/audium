// A source without conversions (the device's own files, localSource.ts): every file plays as it
// is, whatever the quality setting, and a file the browser cannot decode is not converted either.
// Switching between the device and a server empties the queue: the same ids are other songs.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  static loads: string[] = [];
  static plays = 0;
  preload = "";
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = NaN;
  paused = true;
  error: { code: number } | null = null;
  #src = "";
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  get src() {
    return this.#src;
  }
  set src(v: string) {
    this.#src = v;
    this.error = null;
    if (v) FakeAudio.loads.push(v);
  }
  play() {
    FakeAudio.plays++;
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
vi.stubGlobal("fetch", () =>
  true ? Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })) : Promise.reject(new TypeError("offline")),
);

const track = (id: number): Track =>
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 300_000, codec: "flac", bitrate: 1000 }) as unknown as Track;

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  const { useSource, ALL } = await import("./source.svelte");
  useSource({
    kind: "local",
    can: { ...ALL, transcode: false },
    mediaUrl: (path, params) => `file:${path}${params ? "?" + new URLSearchParams(params as Record<string, string>) : ""}`,
  });
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});
beforeEach(() => vi.useFakeTimers());

const playing = () => FakeAudio.all.filter((a) => a.src).at(-1)!;

describe("a source without conversions", () => {
  it("plays the file as it is, also with a low quality set", () => {
    player.quality = "low";
    player.playTracks([track(1), track(2)], 0, false, null);
    expect(FakeAudio.loads.at(-1)).toMatch(/^file:\/tracks\/1\/stream\?format=raw&/);
  });

  it("does not try a conversion when the file cannot be decoded", async () => {
    player.playTracks([track(3)], 0, false, null);
    const loads = FakeAudio.loads.length;
    const a = playing();
    a.error = { code: 3 }; // MEDIA_ERR_DECODE
    a.dispatchEvent(new Event("error"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeAudio.loads.length).toBe(loads);
    expect(player.error).not.toBeNull();
  });

  it("forgets the queue, also the saved one, when the library changes", async () => {
    player.playTracks([track(4), track(5)], 0, false, null);
    player.saveNow();
    expect(storage.has("audium.player")).toBe(true);
    player.forgetQueue();
    expect(player.current).toBeNull();
    expect(player.playing).toBe(false);
    expect(storage.has("audium.player")).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(storage.get("audium.player") ?? '{"tracks":[]}').tracks).toEqual([]);
  });
});
