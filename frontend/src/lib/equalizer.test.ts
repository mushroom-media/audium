import { afterEach, describe, expect, it, vi } from "vitest";
import { EQ_KEY, EQ_PRESETS, clampGain, coefficients, headroomDb, loadEq, presetOf, responseDb, saveEq, webEq } from "./equalizer";

describe("the filters", () => {
  it("are flat at 0 dB: the sound passes as it is", () => {
    const [b0, b1, b2, a1, a2] = coefficients(2, 0, 48000);
    expect([b0, b1, b2]).toEqual([1, a1, a2]);
    for (const f of [20, 60, 1000, 15000]) expect(responseDb(EQ_PRESETS.flat, f)).toBeCloseTo(0, 12);
  });

  it("lift and lower each band by its dB at its frequency", () => {
    expect(responseDb([0, 0, 6, 0, 0], 1000)).toBeCloseTo(6, 6);
    expect(responseDb([0, 0, 0, -12, 0], 4000)).toBeCloseTo(-12, 6);
    expect(responseDb([0, 0, 0, 0, 12], 100)).toBeCloseTo(0, 1); // far away: hardly
  });

  it("are the same numbers as in the Android app (EqualizerTest.kt)", () => {
    const c = coefficients(2, -3, 44100);
    [0.9772740086009813, -1.8256832765906272, 0.8670974116088195, -1.8256832765906272, 0.8443714202098009].forEach((v, i) => expect(c[i]).toBeCloseTo(v, 12));
    expect(headroomDb(EQ_PRESETS.bass)).toBeCloseTo(-6.250079524031422, 9);
    expect(headroomDb(EQ_PRESETS.loudness)).toBeCloseTo(-6.119266061053263, 9);
  });
});

describe("headroomDb", () => {
  it("lowers the whole by the highest lift, so nothing clips", () => {
    for (const gains of Object.values(EQ_PRESETS)) {
      const level = headroomDb(gains);
      for (let f = 20; f < 20000; f *= 1.05) expect(responseDb(gains, f) + level).toBeLessThanOrEqual(0.05);
    }
    expect(headroomDb([12, 12, 12, 12, 12])).toBeLessThan(-12);
  });

  it("leaves the level alone when nothing is lifted", () => {
    expect(headroomDb(EQ_PRESETS.flat)).toBe(0);
    expect(headroomDb([-6, 0, -3, 0, -12])).toBe(0);
  });
});

describe("presets", () => {
  it("are found again from their values, a changed band is custom", () => {
    expect(presetOf([6, 4, 0, 0, 0])).toBe("bass");
    expect(presetOf([0, 0, 0, 0, 0])).toBe("flat");
    expect(presetOf([6, 4, 0, 0, 1])).toBeNull();
  });

  it("stay within ±12 dB", () => {
    for (const g of Object.values(EQ_PRESETS).flat()) expect(clampGain(g)).toBe(g);
  });
});

describe("kept per device", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) });

  it("is off and flat at first", () => {
    expect(loadEq()).toEqual({ on: false, gains: [0, 0, 0, 0, 0] });
  });

  it("comes back as it was saved", () => {
    saveEq({ on: true, gains: [6, 4, 0, -2, 1] });
    expect(loadEq()).toEqual({ on: true, gains: [6, 4, 0, -2, 1] });
  });

  it("keeps broken values within range and ignores what does not fit", () => {
    storage.set(EQ_KEY, JSON.stringify({ on: true, gains: [30, -30, 2.6, "x", null] }));
    expect(loadEq()).toEqual({ on: true, gains: [12, -12, 3, 0, 0] });
    storage.set(EQ_KEY, JSON.stringify({ on: true, gains: [1, 2] }));
    expect(loadEq().on).toBe(false);
    storage.set(EQ_KEY, "{");
    expect(loadEq().on).toBe(false);
  });
});

describe("webEq", () => {
  afterEach(() => vi.unstubAllGlobals());
  const as = (userAgent: string, maxTouchPoints = 0) => {
    vi.stubGlobal("AudioContext", function () {});
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
    return webEq();
  };

  it("is there in desktop browsers and on Android", () => {
    expect(as("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140")).toBe(true);
    expect(as("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605")).toBe(true);
    expect(as("Mozilla/5.0 (Linux; Android 15) Mobile Chrome/140", 5)).toBe(true);
  });

  it("is not on iPhone and iPad, where Web Audio stops with the screen locked", () => {
    expect(as("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe(false);
    expect(as("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605", 5)).toBe(false); // iPadOS
  });

  it("is not without Web Audio", () => {
    vi.stubGlobal("navigator", { userAgent: "x", maxTouchPoints: 0 });
    vi.stubGlobal("AudioContext", undefined);
    expect(webEq()).toBe(false);
  });
});
