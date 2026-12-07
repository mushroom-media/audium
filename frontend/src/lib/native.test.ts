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
