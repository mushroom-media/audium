// The Android app: the player drives the native playback service (native.ts) instead of <audio>.
// The service gets the current track and those ahead, plays on by itself, and the player follows.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

type Call = { cmd: string; args?: Record<string, unknown> };
const calls: Call[] = [];
let emit: (s: Record<string, unknown>) => void = () => {};
let serviceState: Record<string, unknown> = { id: null, index: 0, positionMs: 0, durationMs: 0, playing: false, ids: [] };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd: cmd.replace("plugin:audium|", ""), args });
    return Promise.resolve(cmd.endsWith("|state") ? serviceState : undefined);
  },
  addPluginListener: (_plugin: string, _event: string, fn: (s: Record<string, unknown>) => void) => {
    emit = fn;
    return Promise.resolve({ unregister: () => {} });
  },
}));

const posts: { url: string; body: unknown }[] = [];
const storage = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile" });
vi.stubGlobal("Audio", class {});
vi.stubGlobal("MediaError", { MEDIA_ERR_NETWORK: 2 });
vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) });
vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", createElement: () => ({ canPlayType: () => "probably" }), documentElement: { lang: "" } }));
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("__TAURI_INTERNALS__", {}); // inside the Tauri app
vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
  if (init?.method === "POST") posts.push({ url, body: JSON.parse(String(init.body ?? "null")) });
  return Promise.resolve(new Response(JSON.stringify({ id: posts.length }), { status: 200, headers: { "Content-Type": "application/json" } }));
});

const track = (id: number): Track => ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 200_000, codec: "mp3", bitrate: 320, cover: null }) as unknown as Track;
const state = (type: string, extra: Record<string, unknown> = {}) => emit({ type, id: null, index: 0, positionMs: 0, durationMs: 200_000, playing: true, ...extra });
const last = (cmd: string) => calls.filter((c) => c.cmd === cmd).at(-1);

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  storage.set("audium.connection", JSON.stringify({ server: "https://music.example.org", token: "tok" }));
  storage.set("audium.player", JSON.stringify({ tracks: [track(7), track(8)], pos: 1, position: 12 }));
  serviceState = { id: 8, index: 1, positionMs: 64_000, durationMs: 200_000, playing: true, ids: [7, 8] };
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
  await vi.waitFor(() => expect(player.position).toBe(64));
  player.saveNow(); // no save timer left on real time
});
beforeEach(() => {
  vi.useFakeTimers();
  player.saveNow(); // a save timer of the last test's clock would hold up all saves
  calls.length = 0;
  posts.length = 0;
});

describe("the Android app plays through the native service", () => {
  it("carries on with what the service plays when the app comes back", () => {
    // From beforeAll: the saved queue was at track 8, 12 s; the service played on to 64 s.
    expect(player.current?.id).toBe(8);
    expect(player.playing).toBe(true);
  });

  it("hands over the current track and those ahead, with the track before for previous", async () => {
    player.playTracks([track(1), track(2), track(3)], 1, false, null);
    await vi.advanceTimersByTimeAsync(0);
    const load = last("load")!.args!;
    expect((load.tracks as { id: number }[]).map((t) => t.id)).toEqual([1, 2, 3]);
    expect(load.index).toBe(1);
    expect(load.play).toBe(true);
    const first = (load.tracks as { url: string; title: string }[])[1];
    expect(first.url).toContain("/tracks/2/stream");
    expect(first.title).toBe("T2");
  });

  it("follows when the service moved on by itself, and counts the play", async () => {
    player.playTracks([track(1), track(2), track(3)], 0, false, null);
    await vi.advanceTimersByTimeAsync(0);
    const loads = calls.filter((c) => c.cmd === "load").length;
    state("advanced", { id: 2, auto: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(player.current?.id).toBe(2);
    expect(player.position).toBe(0);
    expect(calls.filter((c) => c.cmd === "load").length).toBe(loads); // not loaded again
    expect(posts.some((p) => p.url.endsWith("/history") && (p.body as { track_id: number }).track_id === 1)).toBe(true);
  });

  it("gives the service the new tracks ahead when the queue changes", async () => {
    player.playTracks([track(1), track(2)], 0, false, null);
    await vi.advanceTimersByTimeAsync(1500);
    calls.length = 0;
    player.playNext([track(9)]);
    await vi.advanceTimersByTimeAsync(1500);
    expect((last("set_upcoming")!.args!.tracks as { id: number }[]).map((t) => t.id)).toEqual([9, 2]);
    // Nothing changed: nothing sent again.
    calls.length = 0;
    player.setVolume(0.5);
    await vi.advanceTimersByTimeAsync(1500);
    expect(last("set_upcoming")).toBeUndefined();
  });

  it("steers the service: pause, play, seek, volume", async () => {
    player.playTracks([track(1)], 0, false, null);
    state("playing");
    player.pause();
    await vi.advanceTimersByTimeAsync(0);
    expect(last("pause")).toBeTruthy();
    state("pause", { playing: false });
    expect(player.playing).toBe(false);
    player.toggle();
    player.seek(42);
    await vi.advanceTimersByTimeAsync(0);
    expect(last("play")).toBeTruthy();
    expect(last("seek")!.args).toEqual({ positionMs: 42_000 });
    player.setVolume(0.3);
    await vi.advanceTimersByTimeAsync(0);
    expect(last("set_volume")!.args!.volume).toBeCloseTo(0.3);
  });

  it("reports where it is from the service's time", () => {
    player.playTracks([track(1)], 0, false, null);
    state("timeupdate", { positionMs: 33_500 });
    expect(player.position).toBe(33.5);
  });

  it("opens the stream again at the same place after a network error", async () => {
    player.playTracks([track(4), track(5)], 0, false, null);
    state("timeupdate", { positionMs: 80_000 });
    await vi.advanceTimersByTimeAsync(0);
    const loads = calls.filter((c) => c.cmd === "load").length;
    state("error", { error: "network", positionMs: 80_000 });
    await vi.advanceTimersByTimeAsync(6000);
    const reload = calls.filter((c) => c.cmd === "load");
    expect(reload.length).toBe(loads + 1);
    expect(reload.at(-1)!.args!.positionMs).toBe(80_000);
    expect(player.current?.id).toBe(4);
  });

  it("the service gets the server and token of the login", () => {
    expect(calls.length).toBe(0); // (sent at the start, before this test)
  });

  it("logging out stops the service and makes it forget the token", async () => {
    const { forgetToken } = await import("./api");
    forgetToken();
    await vi.advanceTimersByTimeAsync(0);
    expect(last("connect")!.args).toEqual({ server: null, token: null });
  });
});
