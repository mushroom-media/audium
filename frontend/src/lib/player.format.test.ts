// How the player says the current track plays: the original file or a conversion, which the
// "Lossless" tag of Now playing depends on (lossless.ts). It follows a change of the quality, a
// fallback to a conversion, and is empty while the track is not loaded (a restored queue).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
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

const track = (id: number, codec: string): Track =>
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 300_000, codec, bitrate: 900_000 }) as unknown as Track;

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  player.quality = "auto";
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("streamFormat", () => {
  it("is the original when the browser plays the file as it is", () => {
    player.playTracks([track(1, "flac")], 0);
    expect(player.streamFormat).toBe("raw");
  });

  it("is a conversion when the quality asks for a smaller one", () => {
    player.quality = "low";
    player.playTracks([track(2, "flac")], 0);
    expect(player.streamFormat).toBe("opus");
  });

  it("changes with the track", () => {
    player.playTracks([track(3, "flac"), track(4, "wma")], 0);
    expect(player.streamFormat).toBe("raw");
    player.next();
    expect(player.streamFormat).not.toBe("raw");
  });

  it("is empty while the saved track is not loaded", () => {
    player.playTracks([track(5, "flac")], 0);
    player.pause();
    player.saveNow();
    player.reloadSaved();
    expect(player.current?.id).toBe(5);
    expect(player.streamFormat).toBeNull();
  });
});

describe("the tag in Now playing", () => {
  const html = async () => {
    const { default: NowPlaying } = await import("./components/NowPlaying.svelte");
    return render(NowPlaying, {}).body;
  };

  it("shows for a lossless file that plays as it is, in both languages", async () => {
    const { setLanguage } = await import("./i18n.svelte");
    player.playTracks([track(6, "flac")], 0);
    // Only the word, not the file extension / format.
    let out = await html();
    expect(out).toContain("Lossless</span>");
    expect(out).not.toContain("FLAC");
    setLanguage("en");
    out = await html();
    expect(out).toContain("Lossless</span>");
    expect(out).not.toContain("FLAC");
    setLanguage("de");
  });

  it("is not there for a lossy file or a converted stream", async () => {
    player.playTracks([track(7, "mp3")], 0);
    expect(await html()).not.toContain("Lossless");
    player.quality = "low";
    player.playTracks([track(8, "flac")], 0);
    expect(await html()).not.toContain("Lossless");
  });
});
