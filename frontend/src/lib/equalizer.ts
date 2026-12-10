// The equalizer: five bands of ±12 dB, set per device (kept in this browser's storage, not on the
// server: headphones, laptop and hi-fi sound different). The same filters on every platform, so a
// preset sounds alike everywhere: Web Audio's BiquadFilterNode in the browser and the desktop app
// (eqGraph.ts), the same formulas in Kotlin in the Android app's playback service (Equalizer.kt).
//
// It never clips: the higher the bands lift the sound at any frequency, the more the whole is
// lowered first (headroomDb).

export const EQ_BANDS = [60, 250, 1000, 4000, 12000];
export const EQ_MAX_DB = 12;
/** Width of each band (peaking filters, as in a graphic equalizer). */
export const EQ_Q = 1;

export interface EqSettings {
  on: boolean;
  /** dB per band, whole numbers from -12 to 12. */
  gains: number[];
}

export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0],
  bass: [6, 4, 0, 0, 0],
  treble: [0, 0, 0, 3, 6],
  voice: [-4, -2, 3, 4, 0],
  loudness: [6, 2, -1, 2, 5],
};
export type EqPreset = keyof typeof EQ_PRESETS;

export const EQ_KEY = "audium.equalizer";

/** Web Audio in the browser: not on iPhone and iPad, where it is stopped once the screen locks,
 * and with it the music (iPadOS says it is a Mac, but one with touch). */
export const webEq = (): boolean =>
  typeof AudioContext === "function" && !/iPhone|iPad/.test(navigator.userAgent) && !(/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export const presetOf = (gains: number[]): EqPreset | null =>
  (Object.keys(EQ_PRESETS) as EqPreset[]).find((k) => EQ_PRESETS[k].every((g, i) => g === gains[i])) ?? null;

export const clampGain = (g: unknown): number => (typeof g === "number" && isFinite(g) ? Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, Math.round(g))) : 0);

/** The peaking filter of band `i` at `fs` Hz: [b0, b1, b2, a1, a2], normalised. Audio EQ Cookbook
 * (R. Bristow-Johnson), as the Web Audio spec defines BiquadFilterNode "peaking". */
export function coefficients(i: number, gainDb: number, fs: number): number[] {
  const A = 10 ** (gainDb / 40);
  const w = (2 * Math.PI * EQ_BANDS[i]) / fs;
  const al = Math.sin(w) / (2 * EQ_Q);
  const a0 = 1 + al / A;
  return [(1 + al * A) / a0, (-2 * Math.cos(w)) / a0, (1 - al * A) / a0, (-2 * Math.cos(w)) / a0, (1 - al / A) / a0];
}

/** How much all five bands together lift (dB, + louder) the frequency `f`, at `fs` Hz. */
export function responseDb(gains: number[], f: number, fs = 48000): number {
  const w = (2 * Math.PI * f) / fs;
  let db = 0;
  gains.forEach((g, i) => {
    const [b0, b1, b2, a1, a2] = coefficients(i, g, fs);
    const mag = (c0: number, c1: number, c2: number) =>
      (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
    db += 10 * Math.log10(mag(b0, b1, b2) / mag(1, a1, a2));
  });
  return db;
}

/** The level change (≤ 0 dB) that keeps the loudest frequency where it was: minus the highest
 * lift from 20 Hz to about 20 kHz, in steps of a twelfth of an octave. */
export function headroomDb(gains: number[]): number {
  let peak = 0;
  for (let k = 0; k < 120; k++) peak = Math.max(peak, responseDb(gains, 20 * 2 ** (k / 12)));
  return -peak || 0; // not -0
}

export function loadEq(): EqSettings {
  try {
    const s = JSON.parse(localStorage.getItem(EQ_KEY) ?? "null");
    if (typeof s?.on === "boolean" && s.gains?.length === EQ_BANDS.length) return { on: s.on, gains: s.gains.map(clampGain) };
  } catch {
    /* no storage, or broken */
  }
  return { on: false, gains: [...EQ_PRESETS.flat] };
}

export function saveEq(s: EqSettings) {
  try {
    localStorage.setItem(EQ_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}
