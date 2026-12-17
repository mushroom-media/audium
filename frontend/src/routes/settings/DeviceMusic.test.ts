// The device's folders page starts with what it showed last time (lib/lastKnown.ts) and shows the
// scan as running while one runs.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  key: () => null,
  length: 0,
});
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, location: { href: "http://localhost/" } });
vi.mock("../../lib/localSource", () => ({
  local: async (command: string) => (command === "roots" ? [] : { tracks: 0, scanning: false }),
  usesDevice: () => false,
  setUsesDevice: () => {},
  mayReadMusic: async () => true,
  folderError: () => "",
}));
vi.mock("../../lib/sourceSwitch.svelte", () => ({ findSources: async () => {}, sources: { device: false, server: false }, switchTo: () => {} }));

const { default: DeviceMusic } = await import("./DeviceMusic.svelte");

beforeEach(() => store.clear());

describe("the device's music folders", () => {
  it("starts empty on the very first visit", () => {
    const body = render(DeviceMusic).body;
    expect(body).toContain("Noch kein Ordner.");
    expect(body).toContain("0 Titel");
  });

  it("starts with the last known folders and number of tracks", () => {
    store.set("audium.last.device.roots", JSON.stringify([{ id: 1, path: "/storage/Music" }]));
    store.set("audium.last.device.tracks", "321");
    const body = render(DeviceMusic).body;
    expect(body).toContain("/storage/Music");
    expect(body).toContain("321 Titel");
    expect(body).not.toContain("Noch kein Ordner.");
  });
});
