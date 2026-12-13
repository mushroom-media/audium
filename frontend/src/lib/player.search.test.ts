// A track played from the search comes alone into the queue; with endless playback its radio
// follows, after what was queued meanwhile; without, playback ends after it.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  preload = "";
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = NaN;
  paused = true;
  error = null;
  src = "";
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

const track = (id: number): Track =>
  ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 200_000, codec: "mp3", bitrate: 320 }) as unknown as Track;
const requests: string[] = [];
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
vi.stubGlobal("fetch", (url: string) => {
  requests.push(url);
  const body = /\/tracks\/(\d+)\/radio/.test(url) ? [track(40), track(41), track(42)] : [];
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
});

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});
beforeEach(() => {
  requests.length = 0;
});

const search = { kind: "Suche", name: "„t3“", path: "/search?q=t3" };
const ids = () => player.queue.order.map((i) => player.queue.tracks[i].id);

describe("a track from the search", () => {
  it("with endless playback, its radio follows", async () => {
    player.endless = true;
    player.playTracks([track(3)], 0, false, search);
    expect(ids()).toEqual([3]);
    player.next();
    await vi.waitFor(() => expect(player.current?.id).toBe(40));
    expect(requests.some((u) => u.includes("/tracks/3/radio"))).toBe(true);
    expect(player.source?.ref).toBe("radio:track:3");
  });

  it("without endless playback, playback ends after it", async () => {
    player.endless = false;
    player.playTracks([track(3)], 0, false, search);
    player.next();
    await new Promise((r) => setTimeout(r, 20));
    expect(player.current?.id).toBe(3);
    expect(player.playing).toBe(false);
    expect(requests.some((u) => u.includes("/radio"))).toBe(false);
  });

  it("what was queued meanwhile comes first, the radio after it", async () => {
    player.endless = true;
    player.playTracks([track(3)], 0, false, search);
    player.enqueue([track(9)]);
    player.next();
    expect(player.current?.id).toBe(9);
    player.next();
    await vi.waitFor(() => expect(player.current?.id).toBe(40));
    expect(requests.some((u) => u.includes("/tracks/9/radio"))).toBe(true);
  });
});
