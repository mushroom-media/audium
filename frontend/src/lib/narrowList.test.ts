// The column "downloaded" of track lists is left out in the phone layout.
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load(matches: boolean) {
  const listeners: ((e: { matches: boolean }) => void)[] = [];
  vi.stubGlobal("matchMedia", () => ({ matches, addEventListener: (_: string, f: (e: { matches: boolean }) => void) => listeners.push(f) }));
  return { mod: await import("./narrowList.svelte"), listeners };
}

describe("downloadColumnOn", () => {
  it("keeps the column on a wide screen", async () => {
    const { mod } = await load(false);
    expect(mod.downloadColumnOn(true)).toBe(true);
    expect(mod.downloadColumnOn(false)).toBe(false);
  });

  it("drops it in the phone layout", async () => {
    const { mod } = await load(true);
    expect(mod.narrowList.on).toBe(true);
    expect(mod.downloadColumnOn(true)).toBe(false);
  });

  it("follows the window when it gets narrow or wide", async () => {
    const { mod, listeners } = await load(false);
    listeners.forEach((f) => f({ matches: true }));
    expect(mod.downloadColumnOn(true)).toBe(false);
    listeners.forEach((f) => f({ matches: false }));
    expect(mod.downloadColumnOn(true)).toBe(true);
  });

  it("is off without matchMedia", async () => {
    vi.stubGlobal("matchMedia", undefined);
    const mod = await import("./narrowList.svelte");
    expect(mod.downloadColumnOn(true)).toBe(true);
  });
});
