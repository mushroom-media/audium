// Playlist import: the file goes to the server, which matches it with the library
// (POST /playlists/import/preview, nothing is saved); what the user keeps is saved as a playlist of
// their own (POST /playlists/import). The pure parts live here so the dialog stays thin.
import { ApiError, post, type Playlist } from "./api";
import { t } from "./i18n.svelte";

export interface ImportTrack {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration_ms: number;
}

export interface ImportEntry {
  artist: string;
  title: string;
  /** unsure: a track was found, but spelled differently (Remastered, feat.) or one of several with that name */
  status: "found" | "unsure" | "missing";
  track: ImportTrack | null;
}

export interface ImportPreview {
  format: "m3u" | "csv" | "xspf";
  name: string;
  total: number;
  found: number;
  unsure: number;
  missing: number;
  entries: ImportEntry[];
}

/** What the server accepts (playlist_io.MAX_BYTES): a bigger file is refused before it is sent. */
export const MAX_BYTES = 5_000_000;

/** The server's English message (it is also an API for scripts), as a sentence that says what to do. */
export function importMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return t("Das Abgleichen ist fehlgeschlagen. Ist der Server erreichbar?");
  const m = error.serverMessage;
  const rules: [RegExp, (r: RegExpMatchArray) => string][] = [
    [/^the file is empty$/, () => t("Die Datei ist leer. Wähle die exportierte Datei noch einmal aus.")],
    [/^the file is larger than (\d+) MB$/, (r) => tooBig(Number(r[1]))],
    [
      /^this does not look like a playlist file$/,
      () => t("Das ist keine Playlist-Datei. Wähle eine M3U-, M3U8-, CSV- oder XSPF-Datei, die du exportiert hast."),
    ],
    [/^the file has no tracks$/, () => t("In der Datei stehen keine Titel. Prüfe, ob es die richtige Datei ist.")],
    [/^the file has more than (\d+) tracks$/, (r) => t("In der Datei stehen mehr als {n} Titel. Teile die Liste in mehrere Dateien.", { n: Number(r[1]) })],
    [
      /^the CSV needs a column for the title and one for the artist \(found: (.*)\)$/,
      (r) =>
        t(
          "Die CSV-Datei braucht eine Spalte für den Titel (z. B. „Title“ oder „Track Name“) und eine für den Künstler (z. B. „Artist“). Gefunden: {columns}.",
          {
            columns: r[1],
          },
        ),
    ],
    [/^the CSV file is damaged/, () => t("Die CSV-Datei ist beschädigt und lässt sich nicht lesen. Exportiere sie noch einmal.")],
    [/^the XSPF file is not valid XML$/, () => t("Die XSPF-Datei ist kein gültiges XML. Exportiere sie noch einmal.")],
    [
      /^the XSPF file uses a DOCTYPE/,
      () => t("Die XSPF-Datei enthält eine DOCTYPE-Angabe, die audium aus Sicherheitsgründen nicht liest. Exportiere sie noch einmal."),
    ],
  ];
  for (const [re, out] of rules) {
    const found = m.match(re);
    if (found) return out(found);
  }
  return error.message;
}

const tooBig = (mb: number) => t("Die Datei ist größer als {n} MB. Teile die Liste in mehrere kleinere Dateien.", { n: mb });

/** Sends the file to be matched. Throws an Error with a message for the user. */
export async function uploadPreview(file: File): Promise<ImportPreview> {
  if (file.size > MAX_BYTES) throw new Error(tooBig(MAX_BYTES / 1_000_000));
  try {
    // The file is the body (api.ts sends a Blob as it is); its name tells the server the format.
    return await post<ImportPreview>(`/playlists/import/preview?filename=${encodeURIComponent(file.name)}`, file);
  } catch (e) {
    throw new Error(importMessage(e), { cause: e });
  }
}

/** Positions (in the file) of the matches the user has to confirm. */
export function unsureAt(preview: ImportPreview): number[] {
  return preview.entries.flatMap((e, i) => (e.status === "unsure" ? [i] : []));
}

/** The tracks to save, in the file's order: the sure ones and the unsure ones that were not dropped. */
export function keptTracks(preview: ImportPreview, dropped: ReadonlySet<number>): number[] {
  return preview.entries.flatMap((e, i) => (e.track && (e.status === "found" || !dropped.has(i)) ? [e.track.id] : []));
}

/** "Artist – Title", or the title alone when the file names no artist. */
export const credit = (e: { artist: string; title: string }) => (e.artist ? `${e.artist} – ${e.title}` : e.title);

export function saveImport(name: string, trackIds: number[]): Promise<Playlist> {
  return post<Playlist>("/playlists/import", { name: name.trim() || t("Importierte Playlist"), track_ids: trackIds });
}

/** What the dialog shows after a file was chosen: the match, or what to do about it. */
export async function readFile(file: File | undefined): Promise<{ preview: ImportPreview } | { error: string } | null> {
  if (!file) return null;
  try {
    return { preview: await uploadPreview(file) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The saved playlist, or what to tell the user. */
export async function saveOrExplain(name: string, trackIds: number[]): Promise<{ playlist: Playlist } | { error: string }> {
  try {
    return { playlist: await saveImport(name, trackIds) };
  } catch (e) {
    return { error: e instanceof ApiError ? e.message : t("Speichern fehlgeschlagen") };
  }
}
