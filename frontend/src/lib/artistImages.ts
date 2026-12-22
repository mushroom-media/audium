// The lookup of artist pictures from Wikimedia Commons under Einstellungen > Schnittstellen
// (ArtistImages.svelte, backend services/artist_images.py): its progress, the buttons that start it,
// and the watching of a run until it is done.
import { ApiError, get, post, type ArtistImagesProgress } from "./api";
import "./i18n/en.artistImages";
import { t } from "./i18n.svelte";
import { toast } from "./ui.svelte";

export const POLL_MS = 5000;

export const loadProgress = () => get<ArtistImagesProgress>("/admin/artist-images");

/** The lines under the switch: how many have a picture, how many none, how many are still to go. */
export function progressLines(p: ArtistImagesProgress): string[] {
  const lines: string[] = [];
  if (p.found) lines.push(t("{n} Künstler haben ein Bild von Wikimedia Commons.", { n: p.found }));
  if (p.none) lines.push(t("Für {n} Künstler gibt es kein sicheres Bild; sie werden nach sechs Monaten noch einmal geprüft.", { n: p.none }));
  if (p.error) lines.push(t("Bei {n} Künstlern ist die Suche fehlgeschlagen; sie wird wiederholt.", { n: p.error }));
  if (p.locked || p.uploaded) lines.push(t("Von Hand: {n} hochgeladen, {m} entfernt.", { n: p.uploaded, m: p.locked }));
  if (p.running) lines.push(t("Läuft: noch {n} Künstler offen.", { n: p.pending }));
  else if (p.pending) lines.push(t("Noch {n} Künstler offen.", { n: p.pending }));
  return lines;
}

/** Starts a run now; `full` asks again for the artists without a sure picture too. null when it failed. */
export async function startArtistImages(full: boolean): Promise<ArtistImagesProgress | null> {
  try {
    const progress = await post<ArtistImagesProgress>("/admin/artist-images/scan", { full });
    toast(full ? t("Alle Künstler werden neu geprüft") : t("Die Bildsuche läuft"));
    return progress;
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    return null;
  }
}

/** Loads the progress at once and again every POLL_MS while a run goes on; call the result to stop.
 * `refresh()` loads it now (after a switch or a start) and takes up watching again. */
export function watchProgress(onState: (p: ArtistImagesProgress) => void, load = loadProgress, ms = POLL_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const refresh = async () => {
    clearTimeout(timer);
    try {
      const p = await load();
      if (stopped) return;
      onState(p);
      if (p.running) timer = setTimeout(refresh, ms);
    } catch {
      if (!stopped) timer = setTimeout(refresh, ms * 3); // the server is busy or away: try again later
    }
  };
  void refresh();
  return {
    refresh,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
