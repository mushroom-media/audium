// Offline with downloads (offlineSource.ts): the player goes on with the next downloaded track
// instead of stopping at one that has no file, and stops when nothing of the queue is there.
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
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 300_000, codec: "mp3", bitrate: 320 }) as unknown as Track;
let downloaded = new Set([1, 3]);

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  const { useSource, ALL } = await import("./source.svelte");
  useSource({
    kind: "offline",
    can: { ...ALL, transcode: false, edit: false },
    mediaUrl: (path) => {
      const id = Number(path.match(/\/tracks\/(\d+)\/stream/)?.[1]);
      return downloaded.has(id) ? `file:/${id}` : path.startsWith("/tracks/") ? "" : undefined;
    },
  });
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});
beforeEach(() => vi.useFakeTimers());

describe("offline with downloads", () => {
  it("skips a track that is not downloaded", async () => {
    player.playTracks([track(1), track(2), track(3)], 0, false, null);
    expect(player.current?.id).toBe(1);
    player.next();
    await vi.advanceTimersByTimeAsync(10);
    expect(player.current?.id).toBe(3);
    expect(FakeAudio.loads.at(-1)).toBe("file:/3");
  });

  it("stops with a message when nothing of the queue is downloaded", async () => {
    downloaded = new Set();
    player.playTracks([track(4), track(5)], 0, false, null);
    await vi.advanceTimersByTimeAsync(10);
    expect(player.error).not.toBeNull();
    expect(player.current?.id).toBe(4);
    downloaded = new Set([1, 3]);
  });
});
