// The app on the device's own music (session.svelte.ts): no server and no account, the settings
// kept on the device, the local library as the source, pages loaded again after a scan.
import { beforeAll, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>([
  ["audium.mode", "local"],
  ["audium.deviceSettings", JSON.stringify({ theme: "dark", language: "en" })],
]);
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
let scanEvent: ((e: { payload: unknown }) => void) | null = null;
const fetch = vi.fn();
vi.stubGlobal("fetch", fetch);
const root = { dataset: {} as Record<string, string>, removeAttribute: vi.fn(), setAttribute: vi.fn(), lang: "" };
vi.stubGlobal("document", { documentElement: root });
vi.stubGlobal("window", {
  location: { pathname: "/albums", search: "" },
  __TAURI_INTERNALS__: {
    invoke: (cmd: string) => Promise.resolve(cmd === "local_status" ? { tracks: 0, scanning: false, covers: "/c" } : null),
    transformCallback: (cb: (e: { payload: unknown }) => void) => ((scanEvent = cb), 1),
    convertFileSrc: (p: string) => p,
  },
});

let S: typeof import("./session.svelte");
let link: typeof import("./link.svelte").link;
let src: typeof import("./source.svelte");
beforeAll(async () => {
  S = await import("./session.svelte");
  link = (await import("./link.svelte")).link;
  src = await import("./source.svelte");
  await S.loadSession();
});

describe("the app on the device's own music", () => {
  it("needs no server and no account", () => {
    expect(fetch).not.toHaveBeenCalled();
    expect(src.activeSource().kind).toBe("local");
    expect(S.session.ready).toBe(true);
    expect(S.session.user?.id).toBe(0);
    expect(S.session.needsSetup).toBe(false);
  });

  it("uses the settings kept on the device", () => {
    expect(S.session.settings.theme).toBe("dark");
    expect(root.dataset.theme).toBe("dark");
    expect(S.session.settings.language).toBe("en");
  });

  it("keeps a changed setting on the device, not on a server", async () => {
    await S.saveSettings({ theme: "light" });
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.parse(store.get("audium.deviceSettings")!).theme).toBe("light");
  });

  it("loads the page shown again when a scan found something new", () => {
    const before = link.epoch;
    scanEvent!({ payload: { done: true, summary: { added: 1, updated: 0, removed: 0 } } });
    expect(link.epoch).toBe(before + 1);
  });
});
