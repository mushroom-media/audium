// Downloads in the app (downloads.svelte.ts): the settings of this device, the stream of each
// quality, the token and "only over Wi-Fi" handed to the app's worker, its progress followed.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>([["audium.connection", JSON.stringify({ server: "http://nas:8091", token: "t1" })]]);
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const connection = Object.assign(new EventTarget(), { type: "wifi" });
vi.stubGlobal("navigator", { userAgent: "Android", connection });
const calls: [string, unknown][] = [];
type Listener = (e: { payload: unknown }) => void;
const callbacks: Listener[] = [];
const listeners: Record<string, Listener> = {};
const onEvent = (e: { payload: unknown }) => listeners.download(e);
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
      if (cmd === "plugin:event|listen") {
        const { event, handler } = args as { event: string; handler: number };
        listeners[event] = callbacks[handler];
      }
      return Promise.resolve(
        cmd === "download_state"
          ? { tracks: { "5": "done" }, bytes: 1234, auto_bytes: 321, sets: [{ kind: "album", ref: "7", tracks: 2, done: 1, failed: 0 }] }
          : null,
      );
    },
    transformCallback: (cb: Listener) => callbacks.push(cb) - 1,
  },
});

// The server the app is logged in to (api.ts keeps one connection).
let conn: { server: string; token: string | null } | null = { server: "http://nas:8091", token: "t1" };
vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), currentConnection: () => conn }));

const syncFavorites = vi.fn();
vi.mock("./downloadActions", () => ({ syncFavorites, syncSets: vi.fn() }));
const syncAutoDownloads = vi.fn();
vi.mock("./autoDownloads", () => ({ syncAutoDownloads }));
// startDownloads loads these with a fire-and-forget import(); not under test here. Unmocked, the
// import could still be loading their dependencies when the file's tests are over, and vitest
// failed the run with "Cannot load … after the environment was torn down".
vi.mock("./offlineMode.svelte", () => ({ watchOffline: vi.fn(), refreshCatalog: vi.fn() }));
vi.mock("./offlinePlays", () => ({ sendPlays: vi.fn() }));

let D: typeof import("./downloads.svelte");
beforeAll(async () => {
  D = await import("./downloads.svelte");
});
beforeEach(() => {
  calls.length = 0;
});

describe("downloads in the app", () => {
  it("loads the original over Wi-Fi only, unless changed", () => {
    expect(D.downloadSettings()).toEqual({ quality: "original", wifiOnly: true, favorites: true });
    D.saveDownloadSettings({ quality: "low" });
    expect(D.downloadSettings()).toEqual({ quality: "low", wifiOnly: true, favorites: true });
    D.saveDownloadSettings({ quality: "original" });
  });

  it("asks for the stream of the quality: the original, or Opus, or what the app plays", () => {
    const opus = (mime: string) => mime.includes("opus");
    expect(D.streamFor("original", opus)).toBe("format=raw");
    expect(D.streamFor("high", opus)).toBe("format=opus&bitrate=256");
    expect(D.streamFor("normal", opus)).toBe("format=opus&bitrate=128");
    expect(D.streamFor("low", opus)).toBe("format=opus&bitrate=64");
    // "Original" of a format the app cannot play (AIFF): converted in high quality, as streamed.
    expect(D.streamFor("original", opus, { codec: "pcm", bitrate: 1411000 } as never)).toBe("format=opus&bitrate=192");
    expect(D.streamFor("original", () => true, { codec: "flac", bitrate: 900000 } as never)).toBe("format=raw");
    // No Opus (Safari's web view): a format it plays instead.
    expect(D.streamFor("low", (mime) => mime.includes("mp4"))).not.toContain("opus");
  });

  it("hands the worker the server's token and follows its progress", async () => {
    const interval = vi.spyOn(globalThis, "setInterval");
    await D.startDownloads();
    // The weekly exchange of the automatic downloads is looked after once an hour, and when the server is there.
    const hourly = interval.mock.calls.find(([, ms]) => ms === 3600_000)![0] as () => void;
    // (The start's own catch-up may still be on its way.)
    await new Promise((r) => setTimeout(r, 30));
    syncAutoDownloads.mockClear();
    hourly();
    await vi.waitFor(() => expect(syncAutoDownloads).toHaveBeenCalledOnce());
    interval.mockRestore();
    expect(calls).toContainEqual(["download_auth", { server: "http://nas:8091", token: "t1" }]);
    expect(calls).toContainEqual(["download_pause", { paused: false }]);
    expect(D.downloads).toEqual({ tracks: { "5": "done" }, bytes: 1234, autoBytes: 321, sets: { "album:7": { tracks: 2, done: 1, failed: 0 } } });
    onEvent({ payload: { server: "http://nas:8091", track_id: 6, state: "loading" } });
    expect(D.downloads.tracks["6"]).toBe("loading");
    // Another server's progress is not this one's.
    onEvent({ payload: { server: "http://other", track_id: 7, state: "loading" } });
    expect(D.downloads.tracks["7"]).toBeUndefined();
  });

  it("waits on a mobile network while only Wi-Fi is allowed", async () => {
    connection.type = "cellular";
    connection.dispatchEvent(new Event("change"));
    expect(calls).toContainEqual(["download_pause", { paused: true }]);
    D.saveDownloadSettings({ wifiOnly: false });
    expect(calls.at(-1)).toEqual(["download_pause", { paused: false }]);
    D.saveDownloadSettings({ wifiOnly: true });
    connection.type = "wifi";
    connection.dispatchEvent(new Event("change"));
    expect(calls.at(-1)).toEqual(["download_pause", { paused: false }]);
  });

  it("takes the token back after a logout, and from the old server after a switch", async () => {
    await D.stopDownloads();
    expect(calls.at(-1)).toEqual(["download_auth", { server: "http://nas:8091", token: null }]);
    calls.length = 0;
    await D.stopDownloads(); // nothing handed over any more: nothing to take back
    expect(calls).toEqual([]);
    await D.startDownloads();
    conn = { server: "http://other:8091", token: "t2" }; // logged in to another server
    calls.length = 0;
    await D.startDownloads();
    expect(calls.slice(0, 2)).toEqual([
      ["download_auth", { server: "http://nas:8091", token: null }],
      ["download_auth", { server: "http://other:8091", token: "t2" }],
    ]);
  });

  it("syncs the favorite songs only once the server said which they are, after the last change", async () => {
    conn = { server: "http://nas:8091", token: "t1" };
    await D.startDownloads();
    vi.useFakeTimers();
    // Offline at the start: the favorites are not known, the empty set is not "none".
    expect(D.scheduleFavoritesSync(new Set(), false)).toBeUndefined();
    // Two hearts in a row: the first wait is cancelled (the effect does that), the second syncs.
    const cancel = D.scheduleFavoritesSync(new Set([5]), true)!;
    await vi.advanceTimersByTimeAsync(1000);
    cancel();
    D.scheduleFavoritesSync(new Set([5, 6]), true);
    await vi.advanceTimersByTimeAsync(2500);
    vi.useRealTimers();
    await vi.waitFor(() => expect(syncFavorites).toHaveBeenCalledOnce());
    expect(syncFavorites).toHaveBeenCalledWith(new Set([5, 6]));
  });

  it("deletes the server's downloads when its app password was revoked", async () => {
    conn = { server: "http://nas:8091", token: "t1" };
    await D.startDownloads();
    calls.length = 0;
    listeners["download-unauthorized"]({ payload: "http://other" }); // another server: not this one
    listeners["download-unauthorized"]({ payload: "http://nas:8091" });
    await vi.waitFor(() => expect(calls).toContainEqual(["download_forget", { server: "http://nas:8091" }]));
    expect(calls.filter(([c]) => c === "download_forget")).toHaveLength(1);
  });

  it("looks after the automatic downloads whenever the server is there again", async () => {
    await new Promise((r) => setTimeout(r, 30));
    syncAutoDownloads.mockClear();
    await D.catchUp();
    expect(syncAutoDownloads).toHaveBeenCalledOnce();
  });

  it("takes only a 401 of the app's token as revoked, not a wrong password at the login", () => {
    expect(D.revoked({ path: "/auth/me", withToken: true })).toBe(true);
    expect(D.revoked({ path: "/albums", withToken: true })).toBe(true);
    expect(D.revoked({ path: "/auth/app-login", withToken: false })).toBe(false);
    expect(D.revoked({ path: "/auth/app-login", withToken: true })).toBe(false);
    expect(D.revoked({ path: "/albums", withToken: false })).toBe(false); // the web's cookie session
  });
});
