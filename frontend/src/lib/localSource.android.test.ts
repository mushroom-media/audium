// The device's own music on Android (localSource.ts): the system's permission to read music, and
// files handed to the app's own player service as file:// URLs.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14)" });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const calls: [string, unknown][] = [];
let answers: Record<string, string>[] = [];
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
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

  it("hands the player service the file itself", async () => {
    await L.localSource.handle!("GET", "/tracks", undefined, undefined);
    expect(L.localMediaUrl("/tracks/1/stream")).toBe("file:///storage/emulated/0/Music/a%20b.mp3");
  });
});
