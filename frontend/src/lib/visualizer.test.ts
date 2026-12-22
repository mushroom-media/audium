// What "Now playing" shows in place of the cover, kept per device.
import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
const listeners: Record<string, (e: { key: string }) => void> = {};
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
});
vi.stubGlobal("addEventListener", (type: string, fn: (e: { key: string }) => void) => (listeners[type] = fn));

const { visualizer, loadVisualizer, chooseVisualizer, toggleVisualizer, VIZ_KEY } = await import("./visualizer.svelte");

const active = () => visualizer.kind === "soundwave" && visualizer.shown;
beforeEach(() => {
  storage.clear();
  Object.assign(visualizer, loadVisualizer());
});

describe("the visualizer setting", () => {
  it("is the album cover at first, and toggling does nothing then", () => {
    expect(loadVisualizer()).toEqual({ kind: "album", shown: true });
    expect(active()).toBe(false);
    toggleVisualizer();
    expect(visualizer).toEqual({ kind: "album", shown: true });
    expect(storage.has(VIZ_KEY)).toBe(false);
  });

  it("choosing the sound wave shows it and keeps the choice", () => {
    chooseVisualizer("soundwave");
    expect(active()).toBe(true);
    expect(JSON.parse(storage.get(VIZ_KEY)!)).toEqual({ kind: "soundwave", shown: true });
  });

  it("a tap switches between the sound wave and the cover, and that is kept too", () => {
    chooseVisualizer("soundwave");
    toggleVisualizer();
    expect(active()).toBe(false);
    expect(visualizer.kind).toBe("soundwave");
    expect(JSON.parse(storage.get(VIZ_KEY)!).shown).toBe(false);
    expect(loadVisualizer()).toEqual({ kind: "soundwave", shown: false });
    toggleVisualizer();
    expect(active()).toBe(true);
  });

  it("choosing the album again resets, and choosing the wave again shows it", () => {
    chooseVisualizer("soundwave");
    toggleVisualizer();
    chooseVisualizer("soundwave");
    expect(active()).toBe(true);
    chooseVisualizer("album");
    expect(active()).toBe(false);
  });

  it("ignores broken storage and follows another tab", () => {
    storage.set(VIZ_KEY, "{nope");
    expect(loadVisualizer()).toEqual({ kind: "album", shown: true });
    storage.set(VIZ_KEY, JSON.stringify({ kind: "fireworks" }));
    expect(loadVisualizer().kind).toBe("album");
    storage.set(VIZ_KEY, JSON.stringify({ kind: "soundwave", shown: false }));
    listeners.storage({ key: VIZ_KEY });
    expect(visualizer).toEqual({ kind: "soundwave", shown: false });
    storage.set(VIZ_KEY, JSON.stringify({ kind: "album", shown: true }));
    listeners.storage({ key: "other" });
    expect(visualizer.kind).toBe("soundwave");
  });

  it("works without storage (private mode)", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    });
    expect(loadVisualizer().kind).toBe("album");
    chooseVisualizer("soundwave");
    expect(active()).toBe(true);
  });
});
