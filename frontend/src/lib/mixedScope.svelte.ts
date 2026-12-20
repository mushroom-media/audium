// What the mixed library shows, kept apart from mixedLibrary.svelte.ts: the pages need only this
// (a few lines, in the start bundle), while the source behind it loads when the app has two libraries.

import { link } from "./link.svelte";

const OFF_KEY = "audium.mixed";
const ONLY_KEY = "audium.deviceOnly";

function flag(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setFlag(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

export const scope = $state({
  /** The mixed library is the source now: the filter shows and the lists carry both. */
  mixed: false,
  /** The filter "this device only". */
  deviceOnly: flag(ONLY_KEY) === "1",
});

/** Called when what the mixed library holds in memory is out of date (set by mixedLibrary.svelte.ts). */
export const hooks: { invalidate: (() => void) | null } = { invalidate: null };

/** Whether the user wants both together (the default); a setting for the one who wants them apart. */
export function mixedWanted(): boolean {
  return flag(OFF_KEY) !== "off";
}

export function setMixedWanted(on: boolean) {
  setFlag(OFF_KEY, on ? null : "off");
}

/** The filter "this device only" on or off; the lists load again. */
export function setDeviceOnly(on: boolean) {
  if (scope.deviceOnly === on) return;
  scope.deviceOnly = on;
  setFlag(ONLY_KEY, on ? "1" : null);
  hooks.invalidate?.();
  link.epoch++;
}
