// The device's own music as a source (localSource.ts): requests go to the app's local library,
// streams and covers come from the files, errors are the API's.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const calls: [string, unknown][] = [];
let answer: unknown = null;
let scanEvent: ((e: { payload: unknown }) => void) | null = null;
let fail: unknown = null;
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
      if (fail) return Promise.reject(fail);
      return Promise.resolve(cmd === "local_status" ? { tracks: 3, scanning: false, covers: "C:\\Data\\covers" } : answer);
    },
    transformCallback: (cb: (e: { payload: unknown }) => void) => {
      scanEvent = cb;
      return 1;
    },
    convertFileSrc: (path: string, protocol: string) => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
  },
});

let L: typeof import("./localSource");
beforeAll(async () => {
  // A queue the player saved before a reload.
  store.set("audium.player", JSON.stringify({ tracks: [{ id: 21, title: "Q", duration_ms: 1, path: "C:/Music/q.mp3" }], pos: 0 }));
  L = await import("./localSource");
  await L.startLocal();
});
beforeEach(() => {
  calls.length = 0;
  fail = null;
});

describe("the device's own music as a source", () => {
  it("plays the queue saved before a reload", () => {
    expect(L.localMediaUrl("/tracks/21/stream")).toContain(encodeURIComponent("C:/Music/q.mp3"));
  });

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
    expect(calls).toEqual([["local_request", { method: "GET", path: "/tracks", params: { limit: 5 }, body: null }]]);
    // Its own playlists, favorites and history it keeps itself.
    expect(L.localSource.can.playlists).toBe(true);
    for (const f of ["analysis", "discover", "radio", "users", "remote", "admin", "transcode"] as const) expect(L.localSource.can[f]).toBe(false);
  });

  it("plays a track from its file, found through an earlier answer", async () => {
    answer = { tracks: [{ id: 9, title: "B", duration_ms: 1, path: "C:/Music/b c.flac" }] };
    await L.localSource.handle!("GET", "/albums/1", undefined, undefined);
    expect(L.localMediaUrl("/tracks/9/stream")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Music/b c.flac")}`);
    expect(L.localMediaUrl("/tracks/404/stream")).toBe("");
  });

  it("knows the files of a playlist's items too", async () => {
    answer = { items: [{ item_id: 1, track: { id: 11, title: "C", duration_ms: 1, path: "C:/Music/c.mp3" } }], total: 1, version: 2 };
    await L.localSource.handle!("GET", "/playlists/1/items", undefined, undefined);
    expect(L.localMediaUrl("/tracks/11/stream")).toContain(encodeURIComponent("C:/Music/c.mp3"));
  });

  it("hands a change its body", async () => {
    answer = { id: 1 };
    await L.localSource.handle!("POST", "/playlists", undefined, { name: "Mix", track_ids: [1] });
    expect(calls.at(-1)).toEqual(["local_request", { method: "POST", path: "/playlists", params: {}, body: { name: "Mix", track_ids: [1] } }]);
  });

  it("knows the files of the recently played too", async () => {
    answer = [{ played_at: "2026-12-01", track: { id: 31, title: "R", duration_ms: 1, path: "C:/Music/r.mp3" } }];
    await L.localSource.handle!("GET", "/history/recent", undefined, undefined);
    expect(L.localMediaUrl("/tracks/31/stream")).toContain(encodeURIComponent("C:/Music/r.mp3"));
  });

  it("names a folder's problem in words to translate", () => {
    expect(L.folderError("overlaps: C:/Music")).toContain("liegt in einem anderen");
    expect(L.folderError("scanning")).toContain("läuft ein Scan");
    expect(L.folderError("downloads:/data/downloads")).toContain("Downloads von audium");
    expect(L.folderError("unsupported:provider")).toContain("nicht als Ordner lesen");
    expect(L.folderError(new Error("unsupported:volume"))).toContain("nicht als Ordner lesen");
    expect(L.folderError(new Error("os error 5"))).toBe("Dieser Ordner lässt sich nicht lesen.");
  });

  it("asks the desktop's folder dialog, and has nothing to ask the system for", async () => {
    answer = "C:/Music";
    expect(await L.pickFolder()).toBe("C:/Music");
    expect(calls.at(-1)).toEqual(["local_pick_folder", undefined]);
    expect(await L.musicAccess()).toBeNull();
    expect(await L.askForImages()).toBe(true);
  });

  it("tells a memory card that is out from another folder that is not there", () => {
    expect(L.unreachableHint("/storage/1234-ABCD/Musik")).toContain("Speicherkarte nicht verfügbar – einstecken und neu scannen");
    expect(L.unreachableHint("/storage/emulated/0/Music")).toContain("Ordner nicht erreichbar");
    expect(L.unreachableHint("C:/Music")).toContain("Ordner nicht erreichbar");
  });

  it("says when a scan ended with changes, not for its progress or a scan that found nothing", () => {
    const changed = vi.fn();
    L.onLibraryChanged(changed);
    L.onLibraryChanged(changed); // once per start
    expect(calls.filter(([c]) => c === "plugin:event|listen")).toEqual([["plugin:event|listen", { event: "local-scan", target: { kind: "Any" }, handler: 1 }]]);
    scanEvent!({ payload: { files: 120 } });
    scanEvent!({ payload: { done: true, summary: { added: 0, updated: 0, removed: 0, unchanged: 5, failed: 0 } } });
    scanEvent!({ payload: { done: true, error: "disk gone" } });
    expect(changed).not.toHaveBeenCalled();
    scanEvent!({ payload: { done: true, summary: { added: 2, updated: 0, removed: 0, unchanged: 5, failed: 0 } } });
    expect(changed).toHaveBeenCalledOnce();
  });

  it("shows covers from the cover folder, in the size it has", () => {
    expect(L.localMediaUrl("/covers/abc123/600")).toBe(`http://asset.localhost/${encodeURIComponent("C:/Data/covers/abc123_600.jpg")}`);
    expect(L.localMediaUrl("/covers/abc123/300")).toContain(encodeURIComponent("abc123_600.jpg"));
    expect(L.localMediaUrl("/covers/abc123/64")).toContain(encodeURIComponent("abc123_64.jpg"));
  });

  it("sends a chosen picture as base64 in the request, and words the library's refusals", async () => {
    answer = { cover: "abc", custom_cover: true };
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
    await L.localSource.handle!("POST", "/albums/4/cover", undefined, new Blob([bytes], { type: "image/png" }));
    expect(calls.at(-1)).toEqual([
      "local_request",
      { method: "POST", path: "/albums/4/cover", params: {}, body: { image: btoa(String.fromCharCode(...bytes)) } },
    ]);

    fail = { status: 422, code: "bad_image", message: "not a readable image" };
    await expect(L.localSource.handle!("POST", "/albums/4/cover", undefined, new Blob(["x"]))).rejects.toMatchObject({
      status: 422,
      code: "bad_image",
      message: "Diese Datei lässt sich nicht als Bild lesen. Wähle ein JPG-, PNG- oder WebP-Bild.",
    });
    fail = { status: 413, code: "too_large", message: "the image is too big" };
    await expect(L.localSource.handle!("POST", "/playlists/1/cover", undefined, new Blob(["x"]))).rejects.toMatchObject({
      message: "Das Bild ist zu groß. Wähle eines unter 10 MB.",
    });
  });

  it("refuses a picture over the limit without sending it", async () => {
    calls.length = 0;
    const big = { size: 10_000_001, arrayBuffer: () => Promise.reject(new Error("not read")) };
    Object.setPrototypeOf(big, Blob.prototype);
    await expect(L.localSource.handle!("POST", "/albums/4/cover", undefined, big)).rejects.toMatchObject({
      status: 413,
      code: "too_large",
      message: "Das Bild ist zu groß. Wähle eines unter 10 MB.",
    });
    expect(calls).toEqual([]);
  });

  it("fails as the server would", async () => {
    fail = { status: 404, code: "not_found", message: "album not found" };
    await expect(L.localSource.handle!("GET", "/albums/99", undefined, undefined)).rejects.toMatchObject({ status: 404, code: "not_found" });
  });
});
