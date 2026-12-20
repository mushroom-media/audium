// The device's own music on Android (localSource.ts): the system's permission to read music, and
// files handed to the app's own player service as file:// URLs.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14)" });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const calls: [string, unknown][] = [];
let answers: Record<string, string>[] = [];
let refuse = false;
let scanEvent: ((e: { payload: unknown }) => void) | null = null;
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    transformCallback: (cb: (e: { payload: unknown }) => void) => {
      scanEvent = cb;
      return 1;
    },
    invoke: (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
      if (refuse && cmd.startsWith("plugin:")) return Promise.reject("no");
      if (cmd === "local_status") return Promise.resolve({ tracks: 0, scanning: false, covers: "/data/covers" });
      if (cmd === "local_request") return Promise.resolve({ items: [{ id: 1, duration_ms: 1, path: "/storage/emulated/0/Music/a b.mp3" }] });
      return Promise.resolve(answers.shift() ?? {});
    },
    convertFileSrc: (path: string) => `http://asset.localhost/${encodeURIComponent(path)}`,
  },
});

let L: typeof import("./localSource");
beforeAll(async () => {
  L = await import("./localSource");
  await L.startLocal();
});
beforeEach(() => {
  calls.length = 0;
  answers = [];
  refuse = false;
});

describe("the device's own music on Android", () => {
  it("asks for nothing when reading music is allowed already", async () => {
    answers = [{ audio: "granted", images: "denied", storage: "denied" }];
    expect(await L.mayReadMusic()).toBe(true);
    expect(calls.map(([c]) => c)).toEqual(["plugin:audium|check_permissions"]);
  });

  it("asks for the audio files and the images; images refused is fine", async () => {
    answers = [
      { audio: "prompt", images: "prompt", storage: "denied" },
      { audio: "granted", images: "denied" },
    ];
    expect(await L.mayReadMusic()).toBe(true);
    expect(calls[1]).toEqual(["plugin:audium|request_permissions", { permissions: ["audio", "images"] }]);
  });

  it("asks for storage on an Android before 13, and fails when that is refused", async () => {
    answers = [{ audio: "denied", images: "denied", storage: "prompt" }, { audio: "denied", images: "denied" }, { storage: "granted" }];
    expect(await L.mayReadMusic()).toBe(true);
    answers = [{ audio: "denied", storage: "prompt" }, { audio: "denied" }, { storage: "denied" }];
    expect(await L.mayReadMusic()).toBe(false);
  });

  it("knows what may be read: audio and pictures apart, one storage permission for both before 13", async () => {
    answers = [{ audio: "granted", images: "denied", storage: "denied" }];
    expect(await L.musicAccess()).toEqual({ audio: true, images: false });
    answers = [{ audio: "denied", images: "denied", storage: "granted" }];
    expect(await L.musicAccess()).toEqual({ audio: true, images: true });
    answers = [{ audio: "prompt", images: "prompt", storage: "denied" }];
    expect(await L.musicAccess()).toEqual({ audio: false, images: false });
  });

  it("asks for the pictures alone, and says whether they may be read now", async () => {
    answers = [{ images: "granted" }, { audio: "granted", images: "granted" }];
    expect(await L.askForImages()).toBe(true);
    expect(calls[0]).toEqual(["plugin:audium|request_permissions", { permissions: ["images"] }]);
    answers = [{ images: "denied" }, { audio: "granted", images: "denied", storage: "denied" }];
    expect(await L.askForImages()).toBe(false);
  });

  it("picks a folder through the plugin's dialog: its path, nothing when closed, the reason when it has no path", async () => {
    answers = [{ path: "/storage/1234-ABCD/Musik" }];
    expect(await L.pickFolder()).toBe("/storage/1234-ABCD/Musik");
    expect(calls[0]).toEqual(["plugin:audium|pick_folder", undefined]);
    answers = [{}];
    expect(await L.pickFolder()).toBeNull();
  });

  it("takes a plugin that fails for a refusal, not a crash", async () => {
    refuse = true;
    expect(await L.musicAccess()).toEqual({ audio: false, images: false });
    expect(await L.askForImages()).toBe(false);
  });

  it("hands the player service the file itself", async () => {
    await L.localSource.handle!("GET", "/tracks", undefined, undefined);
    expect(L.localMediaUrl("/tracks/1/stream")).toBe("file:///storage/emulated/0/Music/a%20b.mp3");
  });

  it("gives the service a cover as a file it can read, in the size it has", () => {
    expect(L.localSource.coverFile!("abc123")).toBe("file:///data/covers/abc123_600.jpg");
  });
});

describe("the widgets of the device (their extract is kept by the app)", () => {
  // The call goes out after the plugin's module is loaded: let it.
  const changed = async () => {
    await new Promise((done) => setTimeout(done, 20));
    return calls.filter(([c]) => c === "plugin:audium|local_changed").length;
  };

  it("hear of a playlist or a cover that changed, not of a read or of a favorite", async () => {
    await L.localSource.handle!("GET", "/playlists", undefined, undefined);
    await L.localSource.handle!("POST", "/favorites", undefined, { kind: "track", id: 1 });
    expect(await changed()).toBe(0);
    await L.localSource.handle!("POST", "/playlists", undefined, { name: "Neu" });
    await L.localSource.handle!("POST", "/playlists/3/items", undefined, { track_ids: [1] });
    await L.localSource.handle!("DELETE", "/albums/4/cover", undefined, undefined);
    expect(await changed()).toBe(3);
  });

  it("hear of a music folder that was taken away", async () => {
    await L.local("roots");
    expect(await changed()).toBe(0);
    await L.local("remove_root", { id: 1 });
    expect(await changed()).toBe(1);
  });

  it("hear of a scan that found something, not of one that found nothing", async () => {
    L.onLibraryChanged(() => {});
    scanEvent!({ payload: { done: true, summary: { added: 0, updated: 0, removed: 0 } } });
    expect(await changed()).toBe(0);
    scanEvent!({ payload: { done: true, summary: { added: 2, updated: 0, removed: 0 } } });
    expect(await changed()).toBe(1);
  });

  it("knows which requests change them", () => {
    expect(L.affectsWidgets("POST", "/playlists")).toBe(true);
    expect(L.affectsWidgets("PUT", "/playlists/3/cover")).toBe(true);
    expect(L.affectsWidgets("POST", "/albums/3/cover")).toBe(true);
    expect(L.affectsWidgets("GET", "/playlists")).toBe(false);
    expect(L.affectsWidgets("POST", "/history")).toBe(false);
  });
});
