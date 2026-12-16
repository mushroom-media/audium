// The cover the Android service (widget, notification) gets offline (nativeCoverUrl): a file of
// the downloads, which it reads itself; else the server's address as always.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.mock("./native", () => ({ nativePlayback: true, nativeConnect: () => {} }));
const store = new Map<string, string>([["audium.connection", JSON.stringify({ server: "http://nas:8091", token: "t" })]]);
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: { convertFileSrc: (path: string) => `http://asset.localhost/${encodeURIComponent(path)}` },
});

let O: typeof import("./offlineSource");
let api: typeof import("./api");
let source: typeof import("./source.svelte");
beforeAll(async () => {
  O = await import("./offlineSource");
  api = await import("./api");
  source = await import("./source.svelte");
  O.useCatalog({ sets: [], tracks: [], covers: ["c7"], covers_dir: "/data/user/0/app/files/ab/covers" });
});

describe("the cover for the service", () => {
  it("is the server's address while the server is the source", () => {
    expect(api.nativeCoverUrl("c7")).toMatch(/^http:\/\/nas:8091\/.*\/covers\/c7\/600/);
    expect(api.nativeCoverUrl(null)).toBeNull();
  });

  it("is the downloaded file offline, as a file address the service can read", () => {
    source.useSource(O.offlineSource);
    expect(api.nativeCoverUrl("c7")).toBe("file:///data/user/0/app/files/ab/covers/c7.jpg");
  });

  it("falls back to the server's address for a cover that was not downloaded", () => {
    source.useSource(O.offlineSource);
    expect(api.nativeCoverUrl("c8")).toMatch(/^http:\/\/nas:8091\/.*\/covers\/c8\/600/);
    expect(O.offlineSource.coverFile!("c8")).toBeUndefined();
  });
});
