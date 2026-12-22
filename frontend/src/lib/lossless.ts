// The "Lossless" tag of the player: shown only when the file is lossless AND it plays as it is.
// A converted stream (quality setting, a format the browser cannot play) is lossy, whatever the
// file is. Kept apart from playback.ts: only the lazily loaded "Now playing" view needs it.
import type { Format } from "./playback";

// Codec names as the scanner reports them (backend/audium/scanner/formats.py). Only those a
// browser or the apps play as they are: APE, WavPack, TTA and WMA Lossless are always converted
// (playback.ts), so they never get the tag.
const LOSSLESS = new Set(["flac", "alac", "pcm"]);

export function isLossless(codec: string | null | undefined): boolean {
  return !!codec && LOSSLESS.has(codec);
}

/** The downloads' files carry the extension of what the server sent (downloads.rs): the track's
 * codec says what the original is, not whether the copy was converted. Only these are surely
 * lossless; an .m4a may be ALAC or AAC. */
const LOSSLESS_FILE = /\.(flac|wav|aiff)$/i;

/** The format to show ("FLAC"), or null when the tag is not shown.
 * `format`: how the player plays the track now (null: not loaded). `file`: the downloaded file
 * the player plays, when it plays from the downloads. */
export function losslessTag(codec: string | null | undefined, format: Format | null, file: string | null = null): string | null {
  if (format !== "raw" || !isLossless(codec)) return null;
  if (file !== null && !LOSSLESS_FILE.test(file)) return null;
  return codec!.toUpperCase();
}
