// The Android app: the player drives the native playback service (native.ts) instead of <audio>.
// The service gets the current track and those ahead, plays on by itself, and the player follows.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

type Call = { cmd: string; args?: Record<string, unknown> };
const calls: Call[] = [];
/** An event of the service, as the plugin sends it (PageEvents.kt): to the page's receiver. */
const emit = (s: Record<string, unknown>) => (globalThis as unknown as { __AUDIUM_NATIVE__: (e: string, p: unknown) => void }).__AUDIUM_NATIVE__("state", s);
let serviceState: Record<string, unknown> = { id: null, index: 0, positionMs: 0, durationMs: 0, playing: false, ids: [] };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd: cmd.replace("plugin:audium|", ""), args });
    return Promise.resolve(cmd.endsWith("|state") ? serviceState : undefined);
  },
}));

const markHeard = vi.fn();
vi.mock("./autoDownloads", () => ({ markHeard }));
const posts: { url: string; body: unknown }[] = [];
const storage = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile" });
vi.stubGlobal("Audio", class {});
vi.stubGlobal("MediaError", { MEDIA_ERR_NETWORK: 2 });
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
});
vi.stubGlobal(
  "document",
  Object.assign(new EventTarget(), { visibilityState: "visible", createElement: () => ({ canPlayType: () => "probably" }), documentElement: { lang: "" } }),
);
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("__TAURI_INTERNALS__", {}); // inside the Tauri app
vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
  if (init?.method === "POST") posts.push({ url, body: JSON.parse(String(init.body ?? "null")) });
  return Promise.resolve(new Response(JSON.stringify({ id: posts.length }), { status: 200, headers: { "Content-Type": "application/json" } }));
});

const track = (id: number): Track =>
  ({
    id,
    title: `T${id}`,
    artist: "A",
    artist_id: 1,
    album: "B",
    album_id: 1,
    duration_ms: 200_000,
    codec: "mp3",
    bitrate: 320,
    cover: null,
  }) as unknown as Track;
const state = (type: string, extra: Record<string, unknown> = {}) =>
  emit({ type, id: null, index: 0, positionMs: 0, durationMs: 200_000, playing: true, ...extra });
const last = (cmd: string) => calls.filter((c) => c.cmd === cmd).at(-1);

let player: typeof import("./player.svelte").localPlayer;
let atStart: Call[] = [];
beforeAll(async () => {
  storage.set("audium.connection", JSON.stringify({ server: "https://music.example.org", token: "tok" }));
  storage.set("audium.player", JSON.stringify({ tracks: [track(7), track(8)], pos: 1, position: 12 }));
  storage.set("audium.equalizer", JSON.stringify({ on: true, gains: [6, 4, 0, 0, 0] }));
  serviceState = { id: 8, index: 1, positionMs: 64_000, durationMs: 200_000, playing: true, ids: [7, 8] };
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
  await vi.waitFor(() => expect(player.position).toBe(64));
  player.saveNow(); // no save timer left on real time
  atStart = [...calls];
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

  it("hands the equalizer to the service, which plays it also in the background: at the start and when it changes", async () => {
    expect(player.eqAvailable).toBe(true);
    expect(atStart.find((c) => c.cmd === "set_equalizer")?.args).toEqual({ on: true, gains: [6, 4, 0, 0, 0] });
    player.setEqualizer({ on: false, gains: [0, 0, 0, 3, 6] });
    await vi.advanceTimersByTimeAsync(0);
    expect(last("set_equalizer")!.args).toEqual({ on: false, gains: [0, 0, 0, 3, 6] });
    expect(JSON.parse(storage.get("audium.equalizer")!)).toEqual({ on: false, gains: [0, 0, 0, 3, 6] });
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
    // A played track is noted for the automatic downloads (the weekly exchange replaces it first).
    await vi.waitFor(() => expect(markHeard).toHaveBeenCalledWith(1));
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

  it("the service gets the shuffle setting, for the playlist widget", async () => {
    player.playTracks([track(51)], 0, false, null);
    await vi.advanceTimersByTimeAsync(0);
    calls.length = 0;
    player.toggleShuffle();
    await vi.advanceTimersByTimeAsync(0);
    expect(last("set_prefs")?.args).toEqual({ shuffle: true });
    player.toggleShuffle();
    await vi.advanceTimersByTimeAsync(0);
    expect(last("set_prefs")?.args).toEqual({ shuffle: false });
  });

  it("the service gets the server and token of the login at the start", () => {
    expect(atStart.find((c) => c.cmd === "connect")?.args).toEqual({ server: "https://music.example.org", token: "tok" });
  });

  it("gets the tracks ahead anew after each track it moved on to, so it never runs out", async () => {
    const tracks = Array.from({ length: 14 }, (_, i) => track(100 + i));
    player.playTracks(tracks, 0, false, null);
    await vi.advanceTimersByTimeAsync(1500);
    expect((last("load")!.args!.tracks as { id: number }[]).at(-1)!.id).toBe(110);
    calls.length = 0;
    state("advanced", { id: 101, auto: true });
    await vi.advanceTimersByTimeAsync(1500);
    const up = last("set_upcoming")!.args!;
    expect(up.current).toBe(101);
    expect((up.tracks as { id: number }[]).map((t) => t.id)).toEqual([102, 103, 104, 105, 106, 107, 108, 109, 110, 111]);
  });

  it('keeps the track before the current one in the service, so a second "previous" goes back too', async () => {
    // The Bluetooth button and the notification step back inside the service: with no track before
    // the current one there, "previous" can only restart it.
    player.playTracks([track(51), track(52), track(53), track(54)], 2, false, null);
    await vi.advanceTimersByTimeAsync(1500);
    expect((last("load")!.args!.tracks as { id: number }[]).map((t) => t.id)[0]).toBe(52);
    calls.length = 0;
    state("advanced", { id: 52, auto: false }); // one step back: the service now stands on 52, first in its list
    await vi.advanceTimersByTimeAsync(1500);
    const up = last("set_upcoming")!.args!;
    expect(up.current).toBe(52);
    expect((up.previous as { id: number } | null)?.id).toBe(51);
    // At the very start of the queue there is nothing to go back to.
    calls.length = 0;
    state("advanced", { id: 51, auto: false });
    await vi.advanceTimersByTimeAsync(1500);
    expect(last("set_upcoming")!.args!.previous).toBeNull();
  });

  it("skipping in the notification counts as a skip, not as a play", async () => {
    player.playTracks([track(21), track(22)], 0, false, null);
    await vi.advanceTimersByTimeAsync(0);
    posts.length = 0;
    state("advanced", { id: 22, auto: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(player.current?.id).toBe(22);
    expect(posts.some((p) => p.url.endsWith("/history"))).toBe(false);
  });

  it("a converted stream that broke off early does not count as played through", async () => {
    player.playTracks([{ ...track(23), codec: "ape" }, track(24)], 0, false, null);
    await vi.advanceTimersByTimeAsync(0);
    state("timeupdate", { positionMs: 20_000 });
    posts.length = 0;
    state("advanced", { id: 24, auto: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(player.current?.id).toBe(24);
    expect(posts.some((p) => p.url.endsWith("/history"))).toBe(false);
  });

  it("repeat one is the service's mode, not copies of the track", async () => {
    player.playTracks([track(31), track(32), track(33)], 0, false, null);
    player.cycleRepeat(); // all
    player.cycleRepeat(); // one
    await vi.advanceTimersByTimeAsync(1500);
    const up = last("set_upcoming")!.args!;
    expect(up.repeatOne).toBe(true);
    expect((up.tracks as { id: number }[]).map((t) => t.id)).toEqual([32, 33]);
    player.cycleRepeat(); // off again
    await vi.advanceTimersByTimeAsync(1500);
  });

  it("a stream the server refuses is no network gap", async () => {
    player.playTracks([track(41), track(42)], 0, false, null);
    await vi.advanceTimersByTimeAsync(0);
    calls.length = 0;
    state("error", { error: "source" });
    await vi.advanceTimersByTimeAsync(6000);
    // Not waited for the server: tried converted at once (as for an <audio> error 4).
    expect(last("load")!.args!.tracks).toBeTruthy();
    expect(String((last("load")!.args!.tracks as { url: string }[])[0].url)).toContain("format=opus");
  });

  it("logging out stops the service and makes it forget the token", async () => {
    const { forgetToken } = await import("./api");
    forgetToken();
    await vi.advanceTimersByTimeAsync(0);
    expect(last("connect")!.args).toEqual({ server: null, token: null });
  });
});
