// A home screen widget opens the app at an album or at the player (native.ts, followWidgets).
import { describe, expect, it, vi } from "vitest";

let listener: (e: { path: string }) => void = () => {};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string) => Promise.resolve(cmd.endsWith("|take_open") ? { path: "/albums/5" } : undefined),
  addPluginListener: (_p: string, _e: string, fn: (e: { path: string }) => void) => {
    listener = fn;
    return Promise.resolve({ unregister: () => {} });
  },
}));

describe("opening the app from a widget", () => {
  it("goes where the widget said at the start, and on each later tap", async () => {
    const { followWidgets } = await import("./native");
    const went: string[] = [];
    followWidgets((p) => went.push(p));
    await vi.waitFor(() => expect(went).toEqual(["/albums/5"]));
    listener({ path: "nowPlaying" });
    expect(went).toEqual(["/albums/5", "nowPlaying"]);
  });
});

describe("the web build", () => {
  it("leaves the Android player out, even where the page looks like the app", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_AUDIUM_APP", "");
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14)" });
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const core = await import("@tauri-apps/api/core");
    const invoke = vi.spyOn(core, "invoke");
    const { nativeConnect, nativePlayback } = await import("./native");
    nativeConnect("https://music.example", "token");
    await new Promise((r) => setTimeout(r, 0));
    expect(nativePlayback).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
