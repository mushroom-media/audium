import { afterEach, describe, expect, it, vi } from "vitest";
import { COVER_PRESETS } from "./coverPresets";
import { WIDGET_COVER_PX, idle, presetCoversVersion, syncPresetCovers as sync, type PresetCoverStore } from "./presetCovers";

/** Without waiting for the page to be idle; counts the pauses into `pauses`. */
let pauses = 0;
const syncPresetCovers = (store: PresetCoverStore) =>
  sync(store, async () => {
    pauses++;
  });

/** A browser that draws design n as the JPEG bytes [n] (n read from the SVG's ids), or fails. */
function fakeBrowser(fail = false) {
  const sizes: number[] = [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode = async () => {};
    },
  );
  vi.stubGlobal("document", {
    createElement: () => {
      let drawn = 0;
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: (img: { src: string }) => {
            drawn = Number(/cp(\d+)-/.exec(decodeURIComponent(img.src))![1]);
          },
        }),
        toBlob: (done: (b: Blob | null) => void) => {
          sizes.push(canvas.width);
          done(fail ? null : new Blob([new Uint8Array([drawn])], { type: "image/jpeg" }));
        },
      };
      return canvas;
    },
  });
  return sizes;
}

function store(version: string | null): PresetCoverStore & { saved: { version: string; images: string[] }[] } {
  const saved: { version: string; images: string[] }[] = [];
  return {
    saved,
    version: async () => version,
    save: async (v, images) => void saved.push({ version: v, images }),
  };
}

describe("presetCovers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("has a version that stays the same however often the designs are drawn", () => {
    const v = presetCoversVersion();
    expect(v).toMatch(/^[0-9a-f]{8}-\d+$/);
    expect(presetCoversVersion()).toBe(v);
  });

  it("hands every design to the widgets, in order and small, when the device has another version", async () => {
    const sizes = fakeBrowser();
    const s = store("old");
    expect(await syncPresetCovers(s)).toBe(true);
    expect(s.saved).toHaveLength(1);
    expect(s.saved[0].version).toBe(presetCoversVersion());
    expect(s.saved[0].images).toHaveLength(COVER_PRESETS.length);
    // Base64 of the single byte n: design 1 first.
    expect(s.saved[0].images.map((b) => atob(b).charCodeAt(0))).toEqual(COVER_PRESETS.map((_, i) => i + 1));
    expect(new Set(sizes)).toEqual(new Set([WIDGET_COVER_PX]));
  });

  it("draws one design at a time, each after a pause", async () => {
    fakeBrowser();
    pauses = 0;
    await syncPresetCovers(store(null));
    expect(pauses).toBe(COVER_PRESETS.length);
  });

  it("pauses until the page is idle, or briefly where it cannot tell", async () => {
    vi.useFakeTimers();
    let resolved = false;
    void idle().then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(50);
    expect(resolved).toBe(true);
    vi.useRealTimers();
    const waiting: (() => void)[] = [];
    vi.stubGlobal("requestIdleCallback", (fn: () => void, opts: { timeout: number }) => {
      expect(opts.timeout).toBe(2000);
      waiting.push(fn);
    });
    resolved = false;
    const p = idle().then(() => (resolved = true));
    await Promise.resolve();
    expect(resolved).toBe(false);
    waiting[0]();
    await p;
    expect(resolved).toBe(true);
  });

  it("draws them also when the device has none yet", async () => {
    fakeBrowser();
    const s = store(null);
    expect(await syncPresetCovers(s)).toBe(true);
    expect(s.saved).toHaveLength(1);
  });

  it("draws nothing when the device has these designs already", async () => {
    const sizes = fakeBrowser();
    const s = store(presetCoversVersion());
    expect(await syncPresetCovers(s)).toBe(false);
    expect(s.saved).toHaveLength(0);
    expect(sizes).toHaveLength(0);
  });

  it("keeps nothing when a design cannot be drawn", async () => {
    fakeBrowser(true);
    const s = store(null);
    await expect(syncPresetCovers(s)).rejects.toThrow("could not be drawn");
    expect(s.saved).toHaveLength(0);
  });
});
