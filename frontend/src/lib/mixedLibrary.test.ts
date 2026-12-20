// The mixed library switched on and off (mixedLibrary.svelte.ts).
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const asked: string[] = [];
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: { path?: string }) => {
      asked.push(cmd + (args?.path ?? ""));
      if (cmd === "local_status") return Promise.resolve({ tracks: 1, scanning: false, covers: "C:\\covers" });
      if (cmd === "plugin:event|listen") return Promise.resolve(1);
      if (cmd === "local_request") return Promise.resolve({ items: [], total: 0, next_cursor: null });
      return Promise.resolve([]);
    },
    transformCallback: () => 1,
    convertFileSrc: (path: string) => `asset://${path}`,
  },
});

let M: typeof import("./mixedLibrary.svelte");
let S: typeof import("./source.svelte");
beforeAll(async () => {
  M = await import("./mixedLibrary.svelte");
  S = await import("./source.svelte");
});
beforeEach(() => {
  store.clear();
  M.disableMixed();
  M.setDeviceOnly(false);
});

describe("the mixed library on and off", () => {
  it("is wanted unless the user switched it off", () => {
    expect(M.mixedWanted()).toBe(true);
    M.setMixedWanted(false);
    expect(M.mixedWanted()).toBe(false);
    M.setMixedWanted(true);
    expect(M.mixedWanted()).toBe(true);
  });

  it("becomes the server's source, and the one to come back to after being offline", async () => {
    await M.enableMixed();
    expect(M.scope.mixed).toBe(true);
    expect(S.activeSource()).toBe(S.onlineSource());
    expect(S.activeSource().kind).toBe("server");
    expect(S.activeSource()).not.toBe(S.serverSource);
    await M.enableMixed(); // twice is once
    M.disableMixed();
    expect(M.scope.mixed).toBe(false);
    expect(S.activeSource()).toBe(S.serverSource);
    expect(S.onlineSource()).toBe(S.serverSource);
  });

  it("does not take over while the downloads answer offline", async () => {
    const offline = { kind: "offline" as const, can: S.ALL };
    S.useSource(offline);
    await M.enableMixed();
    expect(S.activeSource()).toBe(offline);
    expect(S.onlineSource()).not.toBe(S.serverSource);
    M.disableMixed();
    expect(S.activeSource()).toBe(offline);
    S.useSource(S.serverSource);
  });

  it("remembers the filter 'this device only' and answers from the device alone then", async () => {
    await M.enableMixed();
    M.setDeviceOnly(true);
    expect(M.scope.deviceOnly).toBe(true);
    expect(store.get("audium.deviceOnly")).toBe("1");
    asked.length = 0;
    const page = (await S.activeSource().handle!("GET", "/tracks", { limit: 10 }, undefined)) as { total: number };
    expect(page.total).toBe(0);
    expect(asked.every((a) => a.startsWith("local_"))).toBe(true); // nothing went to the server
    M.setDeviceOnly(false);
    expect(store.has("audium.deviceOnly")).toBe(false);
    M.refreshMixed();
  });
});
