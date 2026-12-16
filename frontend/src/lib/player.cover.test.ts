// A cover an admin sets or removes shows at once on what plays, not only on the album's page.
import { beforeAll, describe, expect, it, vi } from "vitest";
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
const metadata: { artwork: { src: string }[] }[] = [];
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
vi.stubGlobal("navigator", {
  mediaSession: {
    setActionHandler: () => {},
    set metadata(m: (typeof metadata)[number]) {
      metadata.push(m);
    },
  },
});
vi.stubGlobal(
  "MediaMetadata",
  class {
    constructor(data: object) {
      Object.assign(this, data);
    }
  },
);

const track = (id: number, albumId: number): Track =>
  ({
    id,
    title: `T${id}`,
    artist: "A",
    artist_id: 1,
    album: "B",
    album_id: albumId,
    duration_ms: 300_000,
    codec: "mp3",
    bitrate: 320,
    cover: null,
  }) as unknown as Track;

let albumReachable = true;
vi.stubGlobal("fetch", (url: string) => {
  const album = String(url).includes("/albums/7");
  if (album && !albumReachable) return Promise.reject(new TypeError("offline"));
  const body = album ? { id: 7, tracks: [1, 2].map((id) => ({ ...track(id, 7), cover: "new" })) } : {};
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
});

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
});

describe("a new album cover", () => {
  it("is taken on by the playing track and the queued ones of that album", async () => {
    player.playTracks([track(1, 7), track(2, 7), track(3, 8)], 0, false, null);
    await player.refreshAlbumCover(7);
    expect(player.current?.cover).toBe("new");
    expect(player.queue.tracks.map((t) => t.cover)).toEqual(["new", "new", null]);
    expect(metadata.at(-1)?.artwork[0].src).toContain("/covers/new/256");
  });

  it("changes nothing while the server cannot be reached", async () => {
    player.playTracks([track(1, 7)], 0, false, null);
    albumReachable = false;
    await player.refreshAlbumCover(7);
    expect(player.current?.cover).toBe(null);
  });
});
