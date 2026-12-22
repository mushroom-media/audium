// Settings > Downloads in the app: the automatic downloads are off by default, and when on show
// their space and what is used of it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, location: { href: "http://localhost/" } });
const state = { sets: {} as Record<string, unknown>, bytes: 0, autoBytes: 0, tracks: {} };
vi.mock("../../lib/downloads.svelte", () => ({
  dl: () => Promise.resolve(null),
  downloadSettings: () => ({ quality: "original", wifiOnly: true, favorites: true }),
  downloads: state,
  refreshDownloads: () => Promise.resolve(),
  saveDownloadSettings: () => {},
}));
vi.mock("../../lib/native", () => ({ nativePlayback: false }));
vi.mock("../../lib/autoDownloads", async (original) => ({
  ...(await original<typeof import("../../lib/autoDownloads")>()),
  applyAutoSettings: vi.fn(),
  clearAutoDownloads: vi.fn(),
}));

const { default: Downloads } = await import("./Downloads.svelte");

beforeEach(() => {
  store.clear();
  state.sets = {};
  state.autoBytes = 0;
});

describe("automatic downloads in the settings", () => {
  it("are off by default and show only the switch", () => {
    const body = render(Downloads).body;
    expect(body).toContain("Automatische Downloads");
    expect(body).toContain("Musik automatisch laden");
    expect(body).not.toContain("Speicher dafür");
  });

  it("show the space to choose and what is used when on", () => {
    store.set("audium.autoDownloads", JSON.stringify({ enabled: true, gb: 5, lastRun: null }));
    state.sets = { "autodl:tracks": { tracks: 3, done: 3, failed: 0 } };
    state.autoBytes = 1_500_000_000;
    const body = render(Downloads).body;
    expect(body).toContain("Speicher dafür");
    expect(body).toMatch(/<option value="5" selected[^>]*>5 GB<\/option>/);
    expect(body).toContain("Belegt: 1,5 GB von 5 GB");
    expect(body).toContain("Leeren");
  });
});
