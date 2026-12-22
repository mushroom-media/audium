// Downloaded tracks play from their files, also while the server answers (api.ts, downloaded): a
// track that streams when the phone leaves the home network must go on from its file, at the same
// place, and offline the queue skips what is not downloaded without a message per track.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  static loads: string[] = [];
  static lastEl: FakeAudio;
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
    if (v) {
      FakeAudio.loads.push(v);
      FakeAudio.lastEl = this;
    }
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

let player: typeof import("./player.svelte").localPlayer;
let playableHere: typeof import("./player.svelte").playableHere;
let api: typeof import("./api");
let source: typeof import("./source.svelte");
/** The element that plays (the player has a second one to preload). */
const audio = () => FakeAudio.lastEl;
const last = () => FakeAudio.loads.at(-1);
/** The downloads as the app's catalog says (offlineSource.ts): these ids have a file. */
const download = (...ids: number[]) => (api.downloaded.file = ids.length ? (id) => (ids.includes(id) ? `file:/${id}` : undefined) : null);
/** The track plays on up to second `s`. */
const playedTo = (s: number) => {
  audio().currentTime = s;
  audio().dispatchEvent(new Event("timeupdate"));
};

beforeAll(async () => {
  api = await import("./api");
  source = await import("./source.svelte");
  ({ localPlayer: player, playableHere } = await import("./player.svelte"));
  player.init();
});
beforeEach(() => {
  vi.useFakeTimers();
  download();
});

describe("a downloaded track at home", () => {
  it("plays from its file, not as a stream", () => {
    download(1);
    player.playTracks([track(1), track(2)], 0, false, null);
    expect(last()).toBe("file:/1");
    player.next();
    expect(last()).toContain("/tracks/2/stream");
  });

  it("is not taken for another track of the device's own music", () => {
    download(1);
    source.useSource({ kind: "local", can: source.ALL });
    expect(api.downloadedFile(1)).toBeUndefined();
    source.useSource(source.serverSource);
    expect(api.downloadedFile(1)).toBe("file:/1");
  });
});

describe("the server goes while a stream plays", () => {
  it("goes on from the file at the same place when the source changes", () => {
    player.playTracks([track(5)], 0, false, null);
    expect(last()).toContain("/tracks/5/stream");
    playedTo(42);
    download(5);
    player.sourceChanged();
    expect(last()).toBe("file:/5");
    audio().dispatchEvent(new Event("loadedmetadata"));
    expect(audio().currentTime).toBe(42);
    expect(player.current?.id).toBe(5);
  });

  it("leaves a track that already plays from its file alone", () => {
    download(6);
    player.playTracks([track(6)], 0, false, null);
    const loads = FakeAudio.loads.length;
    player.sourceChanged();
    expect(FakeAudio.loads.length).toBe(loads);
  });

  it("goes on from the file when the stream breaks off, without waiting for the server", () => {
    player.playTracks([track(7)], 0, false, null);
    playedTo(30);
    download(7);
    audio().error = { code: 2 };
    audio().dispatchEvent(new Event("error"));
    expect(last()).toBe("file:/7");
    audio().dispatchEvent(new Event("loadedmetadata"));
    expect(audio().currentTime).toBe(30);
  });

  it("waits for the server when the track is not downloaded", () => {
    player.playTracks([track(8)], 0, false, null);
    playedTo(30);
    const loads = FakeAudio.loads.length;
    audio().error = { code: 2 };
    audio().dispatchEvent(new Event("error"));
    expect(FakeAudio.loads.length).toBe(loads);
    expect(player.buffering).toBe(true);
  });
});

describe("offline, the queue plays what is downloaded", () => {
  beforeAll(() => {
    const files = new Set([101, 105, 109]);
    source.useSource({
      kind: "offline",
      can: { ...source.ALL, transcode: false, edit: false },
      mediaUrl: (path) => {
        const id = Number(path.match(/\/tracks\/(\d+)\/stream/)?.[1]);
        return files.has(id) ? `file:/${id}` : path.startsWith("/tracks/") ? "" : undefined;
      },
    });
  });

  it("skips what is not downloaded without a message and ends with one", async () => {
    const queue = Array.from({ length: 20 }, (_, i) => track(101 + i));
    const before = FakeAudio.loads.length;
    player.playTracks(queue, 0, false, null);
    expect(last()).toBe("file:/101");
    player.next();
    await vi.advanceTimersByTimeAsync(10);
    expect(player.current?.id).toBe(105);
    expect(player.error).toBeNull();
    player.next();
    await vi.advanceTimersByTimeAsync(10);
    expect(player.current?.id).toBe(109);
    expect(player.error).toBeNull();
    // Only the three files were ever loaded: no stream, no gap per skipped track.
    expect(FakeAudio.loads.slice(before)).toEqual(["file:/101", "file:/105", "file:/109"]);
    player.next();
    await vi.advanceTimersByTimeAsync(10);
    expect(player.error).toBe("Keine heruntergeladenen Titel mehr in der Warteschlange");
    expect(player.playing).toBe(false);
    expect(FakeAudio.loads.slice(before)).toHaveLength(3);
  });

  it("knows which rows of the queue are not playable", () => {
    expect(playableHere(101)).toBe(true);
    expect(playableHere(102)).toBe(false);
  });
});
