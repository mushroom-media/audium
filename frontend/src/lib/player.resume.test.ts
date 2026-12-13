// A stream that breaks because the server is away goes on at the same place once it is back; not
// another track, not when paused meanwhile, and not for ever when the server is there.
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

let serverUp = true;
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
  serverUp ? Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })) : Promise.reject(new TypeError("offline")),
);

const track = (id: number): Track =>
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 300_000, codec: "mp3", bitrate: 320 }) as unknown as Track;

let player: typeof import("./player.svelte").localPlayer;
let resetLink: () => void;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  ({ resetLink } = await import("./link.svelte"));
  player.init();
});
beforeEach(() => {
  vi.useFakeTimers();
  serverUp = true;
  resetLink();
});

/** The element that plays (the last one given a source). */
const playing = () => FakeAudio.all.filter((a) => a.src).at(-1)!;
function breakStream() {
  const a = playing();
  a.error = { code: 2 };
  a.dispatchEvent(new Event("error"));
}

describe("a stream that breaks off", () => {
  it("goes on at the same place once the server is back", async () => {
    player.playTracks([track(1), track(2)], 0, false, null);
    player.position = 95;
    serverUp = false;
    const loads = FakeAudio.loads.length;
    breakStream();
    await vi.advanceTimersByTimeAsync(8000);
    expect(FakeAudio.loads.length).toBe(loads); // nothing while it is away, and no skip
    expect(player.current?.id).toBe(1);
    serverUp = true;
    await vi.advanceTimersByTimeAsync(6000);
    expect(FakeAudio.loads.length).toBe(loads + 1);
    expect(FakeAudio.loads.at(-1)).toContain("/tracks/1/");
    expect(player.current?.id).toBe(1);
    expect(player.position).toBe(95);
  });

  it("stays paused when paused during the gap", async () => {
    player.playTracks([track(3)], 0, false, null);
    player.position = 40;
    serverUp = false;
    breakStream();
    player.pause();
    const plays = FakeAudio.plays;
    serverUp = true;
    await vi.advanceTimersByTimeAsync(6000);
    expect(FakeAudio.plays).toBe(plays);
    expect(player.position).toBe(40);
  });

  it("does not start the next track where the broken one stopped", async () => {
    player.playTracks([track(4), track(5)], 0, false, null);
    player.position = 150;
    serverUp = false;
    breakStream();
    player.next(); // during the gap
    breakStream(); // track 5 cannot load either
    serverUp = true;
    await vi.advanceTimersByTimeAsync(6000);
    expect(player.current?.id).toBe(5);
    expect(player.position).toBe(0);
  });

  it("ends in the error when it breaks again and again while the server is there", async () => {
    player.playTracks([track(6)], 0, false, null);
    player.position = 10;
    const loads = FakeAudio.loads.length;
    for (let i = 0; i < 6; i++) {
      breakStream();
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(FakeAudio.loads.length - loads).toBe(3);
    expect(player.error).toBeTruthy();
    expect(player.buffering).toBe(false);
  });
});
