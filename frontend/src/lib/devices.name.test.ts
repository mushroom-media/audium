// In the Android app the device is named by the phone's own (Bluetooth) name, not "audium-App auf
// Android" (devices.svelte.ts). A name the user chose in Einstellungen > Geräte stays first.
import { afterEach, describe, expect, it, vi } from "vitest";

const patch = vi.fn((_url: string, body: { name: string }) => Promise.resolve({ id: "dev-1", name: body.name }));
const deviceName = vi.fn();
let custom: string | null = null;

vi.mock("./api", () => ({ put: vi.fn(), get: vi.fn(() => Promise.resolve([])), del: vi.fn(), patch, post: vi.fn(), isApp: true }));
vi.mock("./native", () => ({ nativePlayback: true, native: { deviceName } }));
vi.mock("./player.svelte", () => ({ control: { remote: null }, localPlayer: { queue: { pos: 0, tracks: [], order: [] } } }));
vi.mock("./playerLink", () => ({
  playerStatus: () => ({ playing: false }),
  queueWindow: () => ({ offset: 0, tracks: [] }),
  runCommand: vi.fn(),
  watchPlayer: () => {},
  WINDOW_SIZE: 100,
}));
vi.mock("./remotePlayer.svelte", () => ({ RemotePlayer: class {} }));
vi.mock("./tabs.svelte", () => ({ tabs: { role: "leader" }, onRole: () => {}, shareTarget: () => {}, targetSync: {}, TabRemote: class {} }));
vi.mock("./ui.svelte", () => ({ toast: vi.fn() }));
vi.mock("./i18n.svelte", () => ({ t: (s: string, v?: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v?.[k] ?? "") }));

async function load(name: string | null | Error, chosen: string | null = null) {
  custom = chosen;
  vi.stubGlobal("localStorage", { getItem: (k: string) => (k === "audium.device.name" ? custom : "dev-1"), setItem: () => {}, removeItem: () => {} });
  deviceName.mockReturnValue(name instanceof Error ? Promise.reject(name) : Promise.resolve(name));
  vi.resetModules();
  patch.mockClear();
  const D = await import("./devices.svelte");
  await new Promise((r) => setTimeout(r, 0));
  return D;
}

afterEach(() => vi.unstubAllGlobals());

describe("the name of the Android app's device", () => {
  it("is the phone's Bluetooth name and reaches the server", async () => {
    const D = await load("Pixel von Jesse");
    expect(D.autoDeviceName()).toBe("Pixel von Jesse");
    expect(patch).toHaveBeenCalledWith("/devices/dev-1", { name: "Pixel von Jesse" });
  });

  it("stays the automatic name when the system gives none", async () => {
    const D = await load(null);
    expect(D.autoDeviceName()).toContain("audium-App");
    expect(patch).not.toHaveBeenCalled();
  });

  it("does not replace a name the user chose", async () => {
    const D = await load("Pixel von Jesse", "Wohnzimmer");
    expect(D.autoDeviceName()).toBe("Pixel von Jesse"); // the placeholder of the name field
    expect(patch).not.toHaveBeenCalled();
  });

  it("survives a failing plugin call", async () => {
    const D = await load(new Error("no plugin"));
    expect(D.autoDeviceName()).toContain("audium-App");
  });
});
