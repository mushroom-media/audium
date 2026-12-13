// A built-in cover design as an image file. Own playlists store only the design's number and the
// web UI draws it; the admin's cover of an auto-playlist is an image on the server instead, so that
// Subsonic apps (which cannot draw the designs) show it too.
import { presetSvg } from "./coverPresets";

/** The server keeps at most 600 px of a cover. */
export const PRESET_IMAGE_PX = 600;

/** Design `n` as a standalone SVG document of `px` x `px`; null for unknown numbers. */
export function presetDocument(n: number, px = PRESET_IMAGE_PX): string | null {
  const inner = presetSvg(n);
  if (!inner) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${px}" height="${px}" preserveAspectRatio="xMidYMid slice">${inner}</svg>`;
}

/** Design `n` drawn into a JPEG of `px` (PRESET_IMAGE_PX for uploading; smaller for the
 * Android widgets, presetCovers.ts). */
export async function presetImage(n: number, px = PRESET_IMAGE_PX): Promise<Blob> {
  const doc = presetDocument(n, px);
  if (!doc) throw new Error(`unknown cover design ${n}`);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(doc)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = px;
  canvas.getContext("2d")!.drawImage(img, 0, 0, px, px);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("the cover design could not be drawn"))), "image/jpeg", 0.92),
  );
}
