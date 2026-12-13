// The Android app's plugin (native.ts): its events, and a home screen widget that opens the app at
// an album or at the player (followWidgets), and the cover designs for the widgets.
import { afterEach, describe, expect, it, vi } from "vitest";

const invoked: { cmd: string; args?: Record<string, unknown> }[] = [];
/** What the plugin answers for its version of the cover designs (it drops a key put as null). */
let designs: { version?: string } = {};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => {
    invoked.push({ cmd, args });
    if (cmd.endsWith("|take_open")) return Promise.resolve({ path: "/albums/5" });
    if (cmd.endsWith("|preset_covers_version")) return Promise.resolve(designs);
    return Promise.resolve(undefined);
  },
}));

type Page = { __AUDIUM_NATIVE__?: (event: string, payload: unknown) => void };
/** A page of its own (window), with the module loaded anew in it, as after a reload. */
async function newPage() {
  const page: Page = {};
  vi.stubGlobal("window", page);
  vi.resetModules();
  return { page, native: await import("./native") };
}
/** An event as the plugin sends it (PageEvents.kt): to the receiver of the page there, if any. */
const send = (page: Page, event: string, payload: unknown) => page.__AUDIUM_NATIVE__?.(event, payload);

afterEach(() => vi.unstubAllGlobals());

describe("the plugin's events", () => {
  it("reach the listeners of their name, in the order they came", async () => {
    const { page, native } = await newPage();
    const heard: string[] = [];
    native.onNative<{ type: string }>("state", (s) => heard.push(`a:${s.type}`));
    native.onNative<{ type: string }>("state", (s) => heard.push(`b:${s.type}`));
    native.onNative<{ path: string }>("open", (e) => heard.push(`open:${e.path}`));
    send(page, "state", { type: "play" });
    send(page, "open", { path: "/albums/5" });
    send(page, "other", {}); // nobody listens: nothing happens
    expect(heard).toEqual(["a:play", "b:play", "open:/albums/5"]);
  });

  it("after a reload go to the new page only; the page before keeps nothing of it", async () => {
    const old = await newPage();
    const heard: string[] = [];
    old.native.onNative<{ type: string }>("state", (s) => heard.push(`old:${s.type}`));
    const next = await newPage();
    // Loaded, not listening yet: the plugin finds no listener, and nothing throws.
    expect(() => send(next.page, "state", { type: "timeupdate" })).not.toThrow();
    next.native.onNative<{ type: string }>("state", (s) => heard.push(`new:${s.type}`));
    send(next.page, "state", { type: "playing" });
    expect(heard).toEqual(["new:playing"]);
  });
});

describe("opening the app from a widget", () => {
  it("goes where the widget said at the start, and on each later tap", async () => {
    const { page, native } = await newPage();
    const went: string[] = [];
    native.followWidgets((p) => went.push(p));
    await vi.waitFor(() => expect(went).toEqual(["/albums/5"]));
    send(page, "open", { path: "nowPlaying" });
    expect(went).toEqual(["/albums/5", "nowPlaying"]);
  });
});

describe("the cover designs for the widgets", () => {
  it("are asked for their version and handed over to the plugin", async () => {
    const { native } = await newPage();
    designs = {};
    expect(await native.native.presetCovers.version()).toBeNull();
    designs = { version: "abc-25" };
    expect(await native.native.presetCovers.version()).toBe("abc-25");
    await native.native.presetCovers.save("abc-25", ["AQ=="]);
    expect(invoked.at(-1)).toEqual({ cmd: "plugin:audium|set_preset_covers", args: { version: "abc-25", images: ["AQ=="] } });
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
