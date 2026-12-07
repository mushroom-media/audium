// The Android app opens while the playback service plays a queue a widget started (not the one
// the app had saved): the player takes that queue on, where the service is.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

const track = (id: number): Track => ({ id, title: `T${id}`, artist: "A", artist_id: 1, album: "B", album_id: 1, duration_ms: 200_000, codec: "mp3", bitrate: 320, cover: null }) as unknown as Track;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string) =>
    Promise.resolve(cmd.endsWith("|state") ? { id: 99, index: 98, positionMs: 30_000, durationMs: 200_000, playing: true, ids } : undefined),
  addPluginListener: () => Promise.resolve({ unregister: () => {} }),
}));

// 250 tracks: more than the server gives by id at once.
const ids = Array.from({ length: 250 }, (_, i) => i + 1);
const storage = new Map<string, string>();
const fetched: string[] = [];
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile" });
vi.stubGlobal("Audio", class {});
vi.stubGlobal("MediaError", { MEDIA_ERR_NETWORK: 2 });
vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) });
vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", createElement: () => ({ canPlayType: () => "probably" }), documentElement: { lang: "" } }));
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("__TAURI_INTERNALS__", {});
vi.stubGlobal("fetch", (url: string) => {
  fetched.push(url);
  const asked = new URL(url, "http://x").searchParams.getAll("ids").map(Number);
  const body = url.includes("/tracks/by-ids") ? (asked.length > 200 ? { error: "too many" } : asked.map(track)) : {};
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
});

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  storage.set("audium.connection", JSON.stringify({ server: "https://music.example.org", token: "tok" }));
  storage.set("audium.player", JSON.stringify({ tracks: [track(7), track(8)], pos: 0, position: 5 }));
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
  await vi.waitFor(() => expect(player.current?.id).toBe(99));
});

describe("a queue a widget started", () => {
  it("is taken on, at the track and place the service plays", () => {
    expect(player.queue.tracks.map((t) => t.id)).toEqual(ids);
    expect(player.current?.id).toBe(99);
    expect(player.position).toBe(30);
    expect(player.playing).toBe(true);
    expect(fetched.filter((u) => u.includes("/tracks/by-ids")).length).toBe(3); // in batches of 100
  });
});
