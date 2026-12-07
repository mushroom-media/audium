// The device's own music as a source (localSource.ts): requests go to the app's local library,
// streams and covers come from the files, errors are the API's.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
const calls: [string, unknown][] = [];
let answer: unknown = null;
let fail: unknown = null;
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
      if (fail) return Promise.reject(fail);
      return Promise.resolve(cmd === "local_status" ? { tracks: 3, scanning: false, covers: "C:\\Data\\covers" } : answer);
    },
    convertFileSrc: (path: string, protocol: string) => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
  },
});

let L: typeof import("./localSource");
beforeAll(async () => {
  L = await import("./localSource");
  await L.startLocal();
});
beforeEach(() => {
  calls.length = 0;
  fail = null;
});

describe("the device's own music as a source", () => {
  it("is chosen once and remembered", () => {
    expect(L.usesDevice()).toBe(false);
    L.setUsesDevice(true);
    expect(L.usesDevice()).toBe(true);
    L.setUsesDevice(false);
    expect(L.usesDevice()).toBe(false);
  });

  it("asks the local library in the API's shapes and can do none of a server's features", async () => {
    answer = { items: [{ id: 7, title: "A", duration_ms: 1, path: "C:/Music/a.mp3" }], total: 1, next_cursor: null };
    expect(await L.localSource.handle!("GET", "/tracks", { limit: 5 }, undefined)).toEqual(answer);
    expect(calls).toEqual([["local_request", { method: "GET", path: "/tracks", params: { limit: 5 } }]]);
    for (const f of ["analysis", "discover", "radio", "users", "remote", "admin"] as const) expect(L.localSource.can[f]).toBe(false);
  });

  it("plays a track from its file, found through an earlier answer", async () => {
    answer = { tracks: [{ id: 9, title: "B", duration_ms: 1, path: "C:/Music/b c.flac" }] };
    await L.localSource.handle!("GET", "/albums/1", undefined, undefined);
    expect(L.localMediaUrl("/tracks/9/stream")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Music/b c.flac")}`);
    expect(L.localMediaUrl("/tracks/404/stream")).toBe("");
  });

  it("shows covers from the cover folder, in the size it has", () => {
    expect(L.localMediaUrl("/covers/abc123/600")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Data/covers/abc123_600.jpg")}`);
    expect(L.localMediaUrl("/covers/abc123/300")).toContain(encodeURIComponent("abc123_600.jpg"));
    expect(L.localMediaUrl("/covers/abc123/64")).toContain(encodeURIComponent("abc123_64.jpg"));
  });

  it("fails as the server would", async () => {
    fail = { status: 404, code: "not_found", message: "album not found" };
    await expect(L.localSource.handle!("GET", "/albums/99", undefined, undefined)).rejects.toMatchObject({ status: 404, code: "not_found" });
  });
});
