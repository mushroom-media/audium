// Shuffle as a setting of this device: an album plays in order without changing it, a playlist
// afterwards plays shuffled again; switching shuffle in the player changes it, also during an album.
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
const PLAYLIST = list(40);
const ALBUM = list(12);
const inOrder = (order: number[]) => order.every((v, i) => v === i);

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

/** "Abspielen" on a playlist: no particular track first, shuffle as remembered. */
const playPlaylist = () => player.playTracks(PLAYLIST, null, null, null);
/** "Abspielen" on an album: always in order. */
const playAlbum = () => player.playTracks(ALBUM, 0, false, null);

describe("the remembered shuffle setting", () => {
  it("lets an album play in order and a playlist afterwards shuffled again", () => {
    player.playTracks(PLAYLIST, null, true, null); // the playlist's shuffle button
    player.toggleShuffle();
    player.toggleShuffle(); // switched in the player: on
    expect(player.shufflePref).toBe(true);

    playAlbum();
    expect(player.queue.shuffle).toBe(false); // the button in the player shows the album's queue
    expect(inOrder(player.queue.order)).toBe(true);
    expect(player.shufflePref).toBe(true);

    playPlaylist();
    expect(player.queue.shuffle).toBe(true);
    expect(inOrder(player.queue.order)).toBe(false);
  });

  it("follows the player's switch, also during an album", () => {
    playAlbum();
    player.toggleShuffle(); // on during the album
    expect(player.shufflePref).toBe(true);
    playPlaylist();
    expect(player.queue.shuffle).toBe(true);

    player.toggleShuffle(); // off
    playPlaylist();
    expect(player.queue.shuffle).toBe(false);
    expect(inOrder(player.queue.order)).toBe(true);
  });

  it("plays a clicked track first and the rest shuffled", () => {
    player.shufflePref = true;
    player.playTracks(PLAYLIST, 7, null, null);
    expect(player.current?.id).toBe(8);
    expect(player.queue.shuffle).toBe(true);
  });

  it("is not changed by the shuffle button of a page or by radio", () => {
    player.playTracks(PLAYLIST, null, true, null);
    expect(player.shufflePref).toBe(false);
    player.shufflePref = true;
    player.playRadio(list(5), null);
    expect(player.queue.shuffle).toBe(false);
    player.toggleShuffle(); // shuffle stays off while a station plays
    expect(player.shufflePref).toBe(true);
  });

  it("is switched by a list page that does not play: the next play follows it, a reload keeps it", () => {
    player.setShufflePref(true);
    expect(player.shufflePref).toBe(true);
    player.setShufflePref(true); // no change, nothing to do
    player.reloadSaved(); // saved at once
    expect(player.shufflePref).toBe(true);
    playPlaylist();
    expect(player.queue.shuffle).toBe(true);

    player.setShufflePref(false);
    playPlaylist();
    expect(player.queue.shuffle).toBe(false);
    expect(inOrder(player.queue.order)).toBe(true);
  });

  it("survives a reload", async () => {
    playAlbum();
    player.toggleShuffle();
    await vi.advanceTimersByTimeAsync(1500); // saved
    player.shufflePref = false;
    player.reloadSaved();
    expect(player.shufflePref).toBe(true);
  });

  it("is saved at once, also when the page is left right after switching", () => {
    playAlbum();
    vi.runOnlyPendingTimers(); // saved with shuffle off
    player.toggleShuffle(); // on, and no time passes: a reload follows at once
    player.shufflePref = false;
    player.reloadSaved();
    expect(player.shufflePref).toBe(true);
  });

  it("is the playing device's own when another device starts a list", () => {
    player.shufflePref = true;
    runCommand({ action: "play_tracks", args: { tracks: PLAYLIST, start: null, shuffle: null, source: null } });
    expect(player.queue.shuffle).toBe(true);
    runCommand({ action: "play_tracks", args: { tracks: ALBUM, start: 0, shuffle: false, source: null } });
    expect(player.queue.shuffle).toBe(false);
    expect(player.shufflePref).toBe(true);
  });
});
