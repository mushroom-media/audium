// What "Now playing" shows in place of the cover, as this device keeps it (browser storage, not the
// server: a phone and a desktop may want different things, like the equalizer). The cover is the
// default. With the sound wave chosen, a tap on it in "Now playing" switches between the two, and
// that is kept as well. Kept small: it is part of the start bundle.

export type VisualizerKind = "album" | "soundwave";
export const VIZ_KEY = "audium.visualizer";

export function loadVisualizer(): { kind: VisualizerKind; shown: boolean } {
  try {
    const s = JSON.parse(localStorage.getItem(VIZ_KEY) ?? "null");
    if (s?.kind === "soundwave") return { kind: "soundwave", shown: s.shown !== false };
  } catch {
    /* no storage, or broken */
  }
  return { kind: "album", shown: true };
}

/** With a visualiser chosen, `shown` says whether it is up now (else the cover). */
export const visualizer = $state(loadVisualizer());

function set(kind: VisualizerKind, shown: boolean) {
  Object.assign(visualizer, { kind, shown });
  try {
    localStorage.setItem(VIZ_KEY, JSON.stringify({ kind, shown }));
  } catch {
    /* private mode */
  }
}

export const chooseVisualizer = (kind: VisualizerKind) => set(kind, true);
/** Cover and the chosen visualiser take turns. */
export const toggleVisualizer = () => visualizer.kind === "soundwave" && set("soundwave", !visualizer.shown);

// Changed in another tab of this browser.
if (typeof addEventListener === "function") {
  addEventListener("storage", (e) => e.key === VIZ_KEY && Object.assign(visualizer, loadVisualizer()));
}
