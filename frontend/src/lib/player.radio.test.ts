// Radio from the song that plays: the song goes on where it is, now as part of the station.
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

const radio = { kind: "Radio", name: "T1", path: "/radio/track/1", ref: "radio:track:1" };

describe("radio from the song that plays", () => {
  it("keeps the song where it is: no reload, the queue becomes the station", () => {
    player.playTracks([track(1), track(2)], 0, false, { kind: "Album", name: "B", ref: "album:1" });
    player.position = 73;
    const loads = FakeAudio.loads.length;
    player.playRadio([track(1), track(7), track(8)], radio);
    expect(FakeAudio.loads.length).toBe(loads);
    expect(player.position).toBe(73);
    expect(player.current?.id).toBe(1);
    expect(player.queue.tracks.map((t) => t.id)).toEqual([1, 7, 8]);
    expect(player.radio).toBe(true);
    expect(player.source?.ref).toBe("radio:track:1");
  });

  it("goes on after a pause at the same place", () => {
    player.playTracks([track(1)], 0, false, null);
    player.position = 40;
    player.pause();
    const plays = FakeAudio.plays;
    const loads = FakeAudio.loads.length;
    player.playRadio([track(1), track(9)], radio);
    expect(FakeAudio.plays).toBe(plays + 1);
    expect(FakeAudio.loads.length).toBe(loads);
    expect(player.position).toBe(40);
  });

  it("starts anew when the station starts with another track", () => {
    player.playTracks([track(1)], 0, false, null);
    const loads = FakeAudio.loads.length;
    player.playRadio([track(5), track(1)], radio);
    expect(FakeAudio.loads.length).toBe(loads + 1);
    expect(player.current?.id).toBe(5);
  });
});

describe("radio from a song that is not loaded", () => {
  it("loads it instead of playing what the element still holds", async () => {
    player.endless = false;
    player.playTracks([track(1), track(2)], 0, false, null);
    player.next(); // track 2 plays
    player.next(); // the queue ends: back at track 1, paused, not loaded; the element holds track 2
    await Promise.resolve();
    expect(player.current?.id).toBe(1);
    const loads = FakeAudio.loads.length;
    player.playRadio([track(1), track(9)], radio);
    expect(FakeAudio.loads.length).toBe(loads + 1);
    expect(FakeAudio.loads.at(-1)).toContain("/tracks/1/");
  });
});
