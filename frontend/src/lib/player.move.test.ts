// Moving an upcoming track in the queue (the menu's up, down, start, end), also on command of another device.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  preload = "";
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = NaN;
  paused = true;
  error: { code: number } | null = null;
  src = "";
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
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
const list = (n: number) => Array.from({ length: n }, (_, i) => track(i + 1));

let player: typeof import("./player.svelte").localPlayer;
let runCommand: typeof import("./playerLink").runCommand;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  ({ runCommand } = await import("./playerLink"));
  player.init();
});
beforeEach(() => {
  vi.useFakeTimers();
  player.shufflePref = false;
});
afterEach(() => {
  vi.runOnlyPendingTimers(); // the save of one test does not wait into the next
  vi.useRealTimers();
});

const ids = () => player.queue.order.map((i) => player.queue.tracks[i].id);

describe("moving an upcoming track", () => {
  it("moves it in the queue and leaves the playing track alone", () => {
    player.playTracks(list(5), 0, false, null);
    player.move(1, 3);
    expect(ids()).toEqual([1, 3, 4, 2, 5]);
    expect(player.current?.id).toBe(1);
  });

  it("does the same on command of another device", () => {
    player.playTracks(list(5), 0, false, null);
    runCommand({ action: "move", args: { pos: 4, to: 1 } });
    expect(ids()).toEqual([1, 5, 2, 3, 4]);
  });
});
