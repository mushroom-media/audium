// The Android app started while its playback service holds no queue: the service leaves `id` out
// of its state (a null put into the plugin's JSON object drops the key). A missing id counts as
// no track, like null: the app takes nothing on and the start throws no error.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string) => {
    calls.push(cmd.replace("plugin:audium|", ""));
    return Promise.resolve(cmd.endsWith("|state") ? { index: -1, positionMs: 0, durationMs: 0, playing: false, ids: [] } : undefined);
  },
  addPluginListener: () => Promise.resolve({ unregister: () => {} }),
}));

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
vi.stubGlobal("__TAURI_INTERNALS__", {});
vi.stubGlobal("fetch", () => Promise.resolve(new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } })));

// init() starts adopt without waiting for it: its failure shows only as an unhandled rejection.
const rejections: unknown[] = [];
const onRejection = (reason: unknown) => void rejections.push(reason);
// vitest runs in Node; the frontend has no Node types, so only what is used here.
const { process } = globalThis as unknown as { process: { on(e: string, fn: typeof onRejection): void; off(e: string, fn: typeof onRejection): void } };

let player: typeof import("./player.svelte").localPlayer;
beforeAll(async () => {
  process.on("unhandledRejection", onRejection);
  storage.set("audium.connection", JSON.stringify({ server: "https://music.example.org", token: "tok" }));
  ({ localPlayer: player } = await import("./player.svelte"));
  player.init();
  await vi.waitFor(() => expect(calls).toContain("state"));
  // the answer of "state" is taken on (adopt), and a rejection of it is reported
  await new Promise((done) => setTimeout(done, 10));
});
afterAll(() => void process.off("unhandledRejection", onRejection));

describe("the Android app started without a queue in the service", () => {
  it("throws no error from taking on the service's state", () => {
    expect(rejections.map(String)).toEqual([]);
  });

  it("takes no track on", () => {
    expect(player.current).toBeNull();
    expect(player.playing).toBe(false);
  });
});
