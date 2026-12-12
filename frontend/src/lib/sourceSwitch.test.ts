// The device's music and a server side by side (sourceSwitch.svelte.ts): what is set up, and a
// switch that leaves nothing of the one library in the other.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
let roots: unknown[] = [];
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: { invoke: (cmd: string) => (cmd === "local_roots" ? Promise.resolve(roots) : Promise.reject(new Error(cmd))) },
});
const forgetQueue = vi.fn();
vi.mock("./player.svelte", () => ({ player: { forgetQueue } }));

let S: typeof import("./sourceSwitch.svelte");
beforeAll(async () => {
  // Logged in to a server (api.ts reads it at the start).
  store.set("audium.connection", JSON.stringify({ server: "http://nas:8091", token: "t" }));
  S = await import("./sourceSwitch.svelte");
});
beforeEach(() => {
  store.delete("audium.mode");
  forgetQueue.mockClear();
});

describe("the device's music and a server side by side", () => {
  it("knows what is set up", async () => {
    await S.findSources();
    expect(S.sources).toEqual({ device: false, server: true });
    roots = [{ id: 1, path: "C:/Music" }];
    await S.findSources();
    expect(S.sources).toEqual({ device: true, server: true });
  });

  it("switches to the device and back, and empties the queue each time", () => {
    const reload = vi.fn();
    expect(S.activeKind()).toBe("server");
    S.switchTo("local", reload);
    expect(S.activeKind()).toBe("local");
    expect(forgetQueue).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    S.switchTo("server", reload);
    expect(S.activeKind()).toBe("server");
    expect(forgetQueue).toHaveBeenCalledTimes(2);
  });

  it("does nothing when that source plays already", () => {
    const reload = vi.fn();
    S.switchTo("server", reload);
    expect(reload).not.toHaveBeenCalled();
    expect(forgetQueue).not.toHaveBeenCalled();
  });
});
