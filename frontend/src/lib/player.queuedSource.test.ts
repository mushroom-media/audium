// Now Playing names the source (album, playlist) only for tracks that belong to it.
// A stand-in for HTMLAudioElement records every new src (a reload) and play().
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  static loads: string[] = [];
  static plays = 0;
  preload = "";
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = NaN;
  paused = true;
  error = null;
  #src = "";
  get src() {
    return this.#src;
  }
  set src(v: string) {
    this.#src = v;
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
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
});
vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", createElement: () => new FakeAudio() }));
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("fetch", () => Promise.resolve(new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } })));

const track = (id: number): Track =>
  ({
    id,
    title: `T${id}`,
    artist: "A",
    artist_id: 1,
    album: "B",
    album_id: 1,
    duration_ms: 200_000,
    track_no: id,
    codec: "mp3",
    bitrate: 320,
  }) as unknown as Track;

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});

const album = { kind: "Album", name: "B", path: "/albums/1", ref: "album:1" };

describe("the source in Now Playing", () => {
  it("belongs to the tracks of the source, not to a song put in by hand", () => {
    player.playTracks([track(1), track(2), track(3)], 0, false, album);
    expect(player.playsFromSource).toBe(true);
    player.playNext([track(9)]);
    expect(player.playsFromSource).toBe(true); // still the album track
    player.next();
    expect(player.current?.id).toBe(9);
    expect(player.playsFromSource).toBe(false);
    expect(player.source?.name).toBe("B"); // the queue still goes on with the album
    player.next();
    expect(player.current?.id).toBe(2);
    expect(player.playsFromSource).toBe(true);
  });

  it("holds for queued and appended songs too, and a new start forgets them", () => {
    player.playTracks([track(1), track(2)], 0, false, album);
    player.enqueue([track(8)]);
    player.append([track(7)]);
    player.next();
    expect(player.playsFromSource).toBe(false);
    player.playTracks([track(8), track(2)], 0, false, album);
    expect(player.playsFromSource).toBe(true);
  });

  it("is true without a track", () => {
    player.playTracks([track(1)], 0, false, null);
    expect(player.playsFromSource).toBe(true);
  });
});
