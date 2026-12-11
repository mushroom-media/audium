// The built-in cover designs for the Android app's playlist widget and its picker. They draw with
// RemoteViews, which cannot show these SVG designs, and the server keeps only a design's number.
// So the app draws all designs here, with the same markup as its pages, and hands them to the
// plugin, which keeps them on the device (PresetCovers.kt). Only when they changed: once after
// an install, and after an update that changed a design.
import { COVER_PRESETS } from "./coverPresets";
import { presetDocument, presetImage } from "./presetImage";

/** The size the widgets show a cover at (Widgets.kt asks the server for 256 px too). */
export const WIDGET_COVER_PX = 256;

/** Where the device keeps the designs: the plugin (native.ts). */
export interface PresetCoverStore {
  version(): Promise<string | null>;
  save(version: string, images: string[]): Promise<void>;
}

/** Changes with any design: a hash of their markup (without the ids, which differ per call). */
export function presetCoversVersion(): string {
  let hash = 0x811c9dc5;
  for (let n = 1; n <= COVER_PRESETS.length; n++) {
    const doc = presetDocument(n, WIDGET_COVER_PX)!.replace(/cp\d+-\d+-/g, "");
    for (let i = 0; i < doc.length; i++) hash = Math.imul(hash ^ doc.charCodeAt(i), 0x01000193);
  }
  return `${(hash >>> 0).toString(16).padStart(8, "0")}-${COVER_PRESETS.length}`;
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** Until the page has nothing else to do (or 2 s at most). Drawing a design (film grain, blur) takes
 * a slow phone a good part of a second; one at a time between the page's own work, swipes and
 * scrolling stay smooth meanwhile. */
export const idle = () =>
  new Promise<void>((done) => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => done(), { timeout: 2000 }) : setTimeout(done, 50)));

/** Hands the designs to the device if it has others (or none), one drawn after each `pause`;
 * true if it did. */
export async function syncPresetCovers(store: PresetCoverStore, pause = idle): Promise<boolean> {
  const version = presetCoversVersion();
  if ((await store.version()) === version) return false;
  const images: string[] = [];
  for (let n = 1; n <= COVER_PRESETS.length; n++) {
    await pause();
    images.push(await base64(await presetImage(n, WIDGET_COVER_PX)));
  }
  await store.save(version, images);
  return true;
}
