import { describe, expect, it } from "vitest";
import { covered, topInsets } from "./insets";

// Lines as `dumpsys window` of the emulator (API 37, pixel_6) writes them.
const bar = (height: number) => `        InsetsSource id=4b0e0000 type=statusBars frame=[0,0][1080,${height}] visible=true flags= sideHint=TOP\n`;
const cutout = "        InsetsSource id=27 type=displayCutout frame=[0,0][1080,128] visible=true flags= sideHint=TOP\n";
const navigation = "        InsetsSource id=8680001 type=navigationBars frame=[0,2337][1080,2400] visible=true sideHint=BOTTOM\n";

describe("topInsets", () => {
  it("reads a status bar as high as the cutout", () => {
    expect(topInsets(bar(128) + cutout + navigation)).toEqual({ statusBar: 128, cutout: 128 });
  });

  it("reads a status bar lower than the cutout", () => {
    const insets = topInsets(bar(63) + cutout + navigation);
    expect(insets).toEqual({ statusBar: 63, cutout: 128 });
    expect(covered(insets)).toBe(128);
  });

  it("takes the status bar on a screen without a cutout", () => {
    const insets = topInsets(bar(63) + navigation);
    expect(insets).toEqual({ statusBar: 63, cutout: 0 });
    expect(covered(insets)).toBe(63);
  });

  it("ignores a cutout that is not at the top", () => {
    const below = "InsetsSource id=2b type=displayCutout frame=[0,2272][1080,2400] visible=true sideHint=BOTTOM\n";
    expect(topInsets(bar(63) + below).cutout).toBe(0);
  });

  it("fails without a status bar", () => {
    expect(() => topInsets(cutout)).toThrow("no status bar");
  });
});
