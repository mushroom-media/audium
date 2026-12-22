// Das Playlist-Widget startet in der Android-App eine Warteschlange im Wiedergabedienst, während
// die App schon einen anderen Titel spielt: der Player der App muss danach denselben Titel zeigen
// wie der Dienst (Widget, Mediensteuerung), auch wenn die App im Hintergrund war.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Track } from "./api";

type Call = { cmd: string; args?: Record<string, unknown> };
const calls: Call[] = [];
const emit = (s: Record<string, unknown>) => (globalThis as unknown as { __AUDIUM_NATIVE__: (e: string, p: unknown) => void }).__AUDIUM_NATIVE__("state", s);
let serviceState: Record<string, unknown> = { id: null, index: 0, positionMs: 0, durationMs: 0, playing: false, ids: [] };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd: cmd.replace("plugin:audium|", ""), args });
    return Promise.resolve(cmd.endsWith("|state") ? serviceState : undefined);
  },
}));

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

const storage = new Map<string, string>();
const doc = Object.assign(new EventTarget(), {
  visibilityState: "visible",
  createElement: () => ({ canPlayType: () => "probably" }),
  documentElement: { lang: "" },
});
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile" });
vi.stubGlobal("Audio", class {});
vi.stubGlobal("MediaError", { MEDIA_ERR_NETWORK: 2 });
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
});
vi.stubGlobal("document", doc);
vi.stubGlobal("addEventListener", () => {});
vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "" });
vi.stubGlobal("window", globalThis);
vi.stubGlobal("__TAURI_INTERNALS__", {});
vi.stubGlobal("fetch", (url: string) => {
  const asked = new URL(url, "http://x").searchParams.getAll("ids").map(Number);
  const body = url.includes("/tracks/by-ids") ? asked.map(track) : {};
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
});

const state = (type: string, extra: Record<string, unknown> = {}) =>
  emit({ type, id: null, index: 0, positionMs: 0, durationMs: 200_000, playing: true, ...extra });

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  storage.set("audium.connection", JSON.stringify({ server: "https://music.example.org", token: "tok" }));
  storage.set("audium.player", JSON.stringify({ tracks: [track(1), track(2), track(3)], pos: 0, position: 5 }));
  serviceState = { id: 1, index: 0, positionMs: 5000, durationMs: 200_000, playing: true, ids: [1, 2, 3] };
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
  await vi.waitFor(() => expect(player.current?.id).toBe(1));
});

describe("das Playlist-Widget startet, während die App einen anderen Titel spielt", () => {
  it("der Player der App übernimmt die neue Warteschlange des Dienstes", async () => {
    // Das Widget ersetzt die Warteschlange im Dienst; die App läuft weiter und hört nur die Zustände.
    serviceState = { id: 99, index: 0, positionMs: 0, durationMs: 180_000, playing: true, ids: [99, 100] };
    state("playing", { id: 99, positionMs: 400, durationMs: 180_000 });
    await vi.waitFor(() => expect(player.current?.id).toBe(99));
    expect(player.queue.tracks.map((t) => t.id)).toEqual([99, 100]);
    expect(player.playing).toBe(true);
  });

  it("war die App im Hintergrund, stimmt sie beim Zurückkehren wieder mit dem Dienst überein", async () => {
    // Im Hintergrund kam kein Ereignis an; der Dienst spielt inzwischen Titel 100.
    serviceState = { id: 100, index: 1, positionMs: 9000, durationMs: 200_000, playing: true, ids: [99, 100] };
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(player.current?.id).toBe(100));
    expect(player.position).toBe(9);
  });
});
