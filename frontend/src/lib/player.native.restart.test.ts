// The Android app after the system ended it while a track was paused: the service still holds the
// track, paused. The app takes it on as the playing row of the list it came from, and a tap there
// goes on in the service instead of starting the track anew.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";
import { rowPlaying } from "./playingRow";

const calls: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string) => {
    calls.push(cmd.replace("plugin:audium|", ""));
    return Promise.resolve(
      cmd.endsWith("|state") ? { id: 12, index: 1, positionMs: 30_000, durationMs: 200_000, playing: false, ids: [11, 12, 13] } : undefined,
    );
  },
}));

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
vi.stubGlobal("__TAURI_INTERNALS__", {});
vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })));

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

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  storage.set("audium.connection", JSON.stringify({ server: "https://music.example.org", token: "tok" }));
  // Saved from a shuffled playlist: its tracks in play order, each with its place in the playlist.
  storage.set(
    "audium.player",
    JSON.stringify({
      tracks: [track(11), track(12), track(13)],
      places: [40, 17, 5],
      pos: 1,
      shuffle: true,
      source: { kind: "Playlist", name: "Mix", ref: "playlist:7" },
      position: 30,
    }),
  );
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
  await vi.waitFor(() => expect(calls).toContain("state"));
  await new Promise((done) => setTimeout(done, 0)); // the answer of "state" is taken on (adopt)
});

describe("the Android app back after it was ended while paused", () => {
  it("shows the paused track as the playing row of its list", () => {
    expect(player.playing).toBe(false);
    expect(player.currentIndex).toBe(17);
    expect(rowPlaying({ current: player.current, sourceRef: player.source?.ref, index: player.currentIndex }, 12, "playlist:7", 17)).toBe("here");
  });

  it("goes on in the service when the row is tapped", async () => {
    calls.length = 0;
    player.toggle();
    await vi.waitFor(() => expect(calls).toContain("play"));
    expect(calls).not.toContain("load");
  });
});
