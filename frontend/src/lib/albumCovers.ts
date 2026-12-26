// The fetching of missing album covers under Einstellungen > Schnittstellen (AlbumCovers.svelte,
// backend services/album_cover_scan.py): its progress, the buttons that start and cancel it, and the watching
// of a run until it is done.
import { ApiError, get, post, type AlbumCoverMissing, type AlbumCoversProgress } from "./api";
import "./i18n/en.albumCovers";
import { t } from "./i18n.svelte";
import { toast } from "./ui.svelte";

export const POLL_MS = 5000;

export const loadProgress = () => get<AlbumCoversProgress>("/admin/album-covers");

export const loadMissing = (offset: number, limit = 100) =>
  get<{ total: number; items: AlbumCoverMissing[] }>("/admin/album-covers/missing", { offset, limit });

/** "240 von 1310 Alben geprüft · 198 gefunden · ...": the run in progress, or the last one while its numbers stay. */
export function runLine(p: AlbumCoversProgress): string | null {
  if (!p.total && !p.checked) return null;
  const numbers = { checked: p.checked, total: p.total, found: p.found, none: p.none, error: p.error };
  return p.running
    ? t("Suche läuft: {checked} von {total} Alben geprüft · {found} gefunden · {none} kein sicherer Treffer · {error} Fehler", numbers)
    : t("Zuletzt: {checked} von {total} Alben geprüft · {found} gefunden · {none} kein sicherer Treffer · {error} Fehler", numbers);
}

/** Text for the status of one album of the list; not only colour tells it. */
export function statusText(a: AlbumCoverMissing): string {
  if (a.locked) return t("Cover entfernt, wird nicht mehr gesucht");
  if (a.status === "error") return t("Fehler, wird wiederholt");
  if (a.status === "none") {
    const why = {
      no_id: t("keine MusicBrainz-ID und kein eindeutiger Treffer"),
      ambiguous: t("mehrdeutig"),
      no_image: t("kein Bild vorhanden"),
      unusable: t("Bild nicht brauchbar"),
    }[a.reason ?? "no_id"];
    return `${t("Kein sicherer Treffer")}: ${why}`;
  }
  return a.status === "found" ? t("Gefunden") : t("Noch nicht gesucht");
}

async function call(path: string, body: object | undefined, ok: string): Promise<AlbumCoversProgress | null> {
  try {
    const progress = await post<AlbumCoversProgress>(path, body);
    toast(ok);
    return progress;
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    return null;
  }
}

/** Starts a run now; `full` asks again for the albums without a sure match too. null when it failed. */
export const startAlbumCovers = (full: boolean) =>
  call("/admin/album-covers/scan", { full }, full ? t("Alle Alben werden neu geprüft") : t("Die Suche nach Albumcovern läuft"));

export const cancelAlbumCovers = () => call("/admin/album-covers/cancel", undefined, t("Die Suche nach Albumcovern wurde abgebrochen"));

/** Loads the progress at once and again every POLL_MS while a run goes on; call the result to stop.
 * `refresh()` loads it now (after a switch or a start) and takes up watching again. */
export function watchProgress(onState: (p: AlbumCoversProgress) => void, load = loadProgress, ms = POLL_MS) {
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
      if (!stopped) timer = setTimeout(refresh, ms * 3);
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

/** Width of the progress bar in percent (0 without a run). */
export const percentOf = (p: AlbumCoversProgress): number => (p.total ? Math.min(100, Math.round((p.checked / p.total) * 100)) : 0);

/** A run is going on but does not know its size yet: the bar has no value. */
export const unknownSize = (p: AlbumCoversProgress | null): boolean => !!p?.running && !p.total;

/** The list "Ohne Cover" is loaded while a run goes on, once more when it ended, and when it was never loaded. */
export const needsReload = (running: boolean, wasRunning: boolean, haveList: boolean): boolean => running || wasRunning || !haveList;

/** The list after loading the next page behind `have` (a reload passes []); null when the server did not answer. */
export async function nextList(have: AlbumCoverMissing[], load = loadMissing): Promise<{ items: AlbumCoverMissing[]; total: number } | null> {
  try {
    const page = await load(have.length);
    return { items: [...have, ...page.items], total: page.total };
  } catch {
    return null; // the server is busy: the next change loads it again
  }
}
