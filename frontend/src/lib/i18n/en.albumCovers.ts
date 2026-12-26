// English texts of the album cover scan under Einstellungen > Schnittstellen and of the cover source line on
// the album page. Apart from en.ts because the screens that use them load later.
import { en } from "./en";

export const enAlbumCovers: Record<string, string> = {
  "Fehlende Albumcover aus dem Netz holen": "Fetch missing album covers from the web",
  "Sucht für Alben ohne Cover eines bei MusicBrainz und im Cover Art Archive und nimmt nur sichere Treffer. Gesendet werden nur Albumtitel, Albumkünstler, Titelzahl und MusicBrainz-IDs, nichts über die Nutzer. Etwa eine Anfrage pro Sekunde. Ein Cover aus dem Musikordner oder ein hochgeladenes hat immer Vorrang; die Dateien im Musikordner werden nie verändert.":
    "Looks for albums without a cover at MusicBrainz and the Cover Art Archive and takes sure matches only. Only album title, album artist, number of tracks and MusicBrainz IDs are sent, nothing about the users. About one request per second. A cover from the music folder or an uploaded one always comes first; the files in the music folder are never changed.",
  "Für neue Alben automatisch": "Automatic for new albums",
  "Aus: Die Suche läuft nur, wenn du sie hier startest.": "Off: the search runs only when you start it here.",
  "Albumcover jetzt suchen": "Search album covers now",
  "„Alle neu prüfen“ fragt auch die Alben ohne sicheren Treffer noch einmal.": "“Check all again” also asks the albums without a sure match once more.",
  "{n} Alben haben kein Cover.": "{n} albums have no cover.",
  "Suche läuft: {checked} von {total} Alben geprüft · {found} gefunden · {none} kein sicherer Treffer · {error} Fehler":
    "Search running: {checked} of {total} albums checked · {found} found · {none} no sure match · {error} errors",
  "Zuletzt: {checked} von {total} Alben geprüft · {found} gefunden · {none} kein sicherer Treffer · {error} Fehler":
    "Last run: {checked} of {total} albums checked · {found} found · {none} no sure match · {error} errors",
  "Die Suche nach Albumcovern läuft": "The album cover search is running",
  "Die Suche nach Albumcovern wurde abgebrochen": "The album cover search was cancelled",
  "Ohne Cover ({n})": "Without cover ({n})",
  "Mehr laden": "Load more",
  "Alle Alben werden neu geprüft": "All albums are being checked again",
  "Alle neu prüfen": "Check all again",
  "Noch nicht gesucht": "Not looked up yet",
  "Gefunden": "Found",
  "Kein sicherer Treffer": "No sure match",
  "Fehler, wird wiederholt": "Error, will be tried again",
  "Cover entfernt, wird nicht mehr gesucht": "Cover removed, no more searching",
  "keine MusicBrainz-ID und kein eindeutiger Treffer": "no MusicBrainz ID and no clear match",
  "mehrdeutig": "ambiguous",
  "kein Bild vorhanden": "no image available",
  "Bild nicht brauchbar": "image not usable",
  "Cover: Cover Art Archive": "Cover: Cover Art Archive",
};

Object.assign(en, enAlbumCovers);
