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
  pickFolder: async () => null,
  musicAccess: async () => null,
  askForImages: async () => true,
  unreachableHint: (path: string) =>
    path.startsWith("/storage/1234") ? "Speicherkarte nicht verfügbar – einstecken und neu scannen" : "Ordner nicht erreichbar",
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

  it("says what to do for a folder that is not there, and keeps it listed", () => {
    store.set(
      "audium.last.device.roots",
      JSON.stringify([
        { id: 1, path: "/storage/1234-ABCD/Musik", reachable: false },
        { id: 2, path: "/storage/emulated/0/Music", reachable: true },
      ]),
    );
    const body = render(DeviceMusic).body;
    expect(body).toContain("Speicherkarte nicht verfügbar – einstecken und neu scannen");
    expect(body).toContain("/storage/emulated/0/Music");
    expect(body.match(/nicht verfügbar/g)).toHaveLength(1);
  });

  it("explains what the device asks for before it asks, and what is missing without pictures", () => {
    store.set("audium.last.device.access", JSON.stringify({ audio: false, images: false }));
    let body = render(DeviceMusic).body;
    expect(body).toContain("fragt dein Gerät nach Zugriff auf Musik und Audio");
    expect(body).not.toContain("Zugriff auf Bilder erlauben");
    store.set("audium.last.device.access", JSON.stringify({ audio: true, images: false }));
    body = render(DeviceMusic).body;
    expect(body).toContain("Ohne Zugriff auf Bilder");
    expect(body).toContain("Zugriff auf Bilder erlauben");
    store.set("audium.last.device.access", JSON.stringify({ audio: true, images: true }));
    body = render(DeviceMusic).body;
    expect(body).not.toContain("Zugriff auf Bilder");
    expect(body).not.toContain("fragt dein Gerät");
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
