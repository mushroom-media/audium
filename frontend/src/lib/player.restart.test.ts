// A paused track stays the list's playing row after a restart: the Android app is ended by the
// system once nothing plays, the desktop app restarts for an update only while paused, a browser
// tab is reloaded. The saved queue then has to keep each track's place in the list it came from
// (shuffled, or a window of a long list), and a tap on the row goes on where it stopped.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";
import { rowPlaying } from "./playingRow";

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
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

/** How the playlist's row `index` shows itself (TrackRow.svelte). */
const row = (index: number) =>
  rowPlaying({ current: player.current, sourceRef: player.source?.ref, index: player.currentIndex }, PLAYLIST[index].id, SOURCE.ref, index);

/** Pause at 42 s, then the app or the page starts anew with what it saved. */
function pauseAndRestart() {
  player.position = 42;
  player.pause();
  player.saveNow();
  player.reloadSaved();
}

describe("a paused track after a restart", () => {
  it("is still the playing row of its list when the list played shuffled", () => {
    player.playTracks(PLAYLIST, 150, true, SOURCE);
    player.next(); // some random track of the playlist
    const at = player.currentIndex!;
    pauseAndRestart();
    expect(player.playing).toBe(false);
    expect(row(at)).toBe("here");
    expect(player.currentIndex).toBe(at);
  });

  it("is still the playing row far down a long list", () => {
    player.playTracks(PLAYLIST, 250, false, SOURCE); // the saved queue is a window from 150 on
    pauseAndRestart();
    expect(row(250)).toBe("here");
    expect(row(100)).toBe(null);
  });

  it("goes on where it was paused when its row is tapped", () => {
    player.playTracks(PLAYLIST, 250, false, SOURCE);
    pauseAndRestart();
    const loads = FakeAudio.loads.length;
    // TrackRow: the list's playing row toggles, any other row starts its track anew.
    if (row(250) === "here") player.toggle();
    else player.playTracks(PLAYLIST, 250, false, SOURCE);
    expect(player.playing).toBe(true);
    expect(player.current?.id).toBe(251);
    expect(player.position).toBe(42);
    expect(FakeAudio.loads.length).toBe(loads + 1);
  });

  it("keeps the places through a second save and restart", () => {
    player.playTracks(PLAYLIST, 150, true, SOURCE);
    player.next();
    const at = player.currentIndex!;
    pauseAndRestart();
    pauseAndRestart();
    expect(row(at)).toBe("here");
  });

  it("follows the queue on to the next track after the restart", () => {
    player.playTracks(PLAYLIST, 250, false, SOURCE);
    pauseAndRestart();
    player.next();
    expect(row(251)).toBe("here");
  });
});
