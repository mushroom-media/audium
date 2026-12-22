// English texts of the playlist import (the dialog on the Playlists page). They sit apart from en.ts because those screens load later: the file is added (Object.assign
// onto en) when one of them is loaded, and the start of the app does not carry it.
import { en } from "./en";

export const enPlaylistImport: Record<string, string> = {
  "Importieren": "Import",
  "Playlist importieren": "Import a playlist",
  "Eine Datei, die du selbst exportiert hast, z. B. mit Exportify oder TuneMyMusic. audium gleicht die Titel mit deiner Bibliothek ab, bevor etwas gespeichert wird. Dafür braucht es kein Internet.":
    "A file you exported yourself, for example with Exportify or TuneMyMusic. audium matches the tracks with your library before anything is saved. No internet is needed for this.",
  "Datei hierher ziehen": "Drop a file here",
  "Zum Importieren loslassen": "Drop to import",
  "oder klicken, um eine Datei zu wählen": "or click to choose a file",
  "Aus Datei importieren": "Import from a file",
  "Oder ziehe eine Datei (M3U8, CSV, XSPF) hierher.": "Or drop a file (M3U8, CSV, XSPF) here.",
  "Dein audium-Server kennt den Playlist-Import noch nicht. Aktualisiere ihn auf Version 0.2.12 oder neuer: docker compose pull && docker compose up -d.":
    "Your audium server does not know the playlist import yet. Update it to version 0.2.12 or newer: docker compose pull && docker compose up -d.",
  "Titel werden abgeglichen …": "Matching the tracks …",
  "Das Abgleichen ist fehlgeschlagen. Ist der Server erreichbar?": "Matching failed. Can the server be reached?",
  "Die Datei ist leer. Wähle die exportierte Datei noch einmal aus.": "The file is empty. Choose the exported file again.",
  "Die Datei ist größer als {n} MB. Teile die Liste in mehrere kleinere Dateien.": "The file is larger than {n} MB. Split the list into several smaller files.",
  "Das ist keine Playlist-Datei. Wähle eine M3U-, M3U8-, CSV- oder XSPF-Datei, die du exportiert hast.":
    "This is not a playlist file. Choose an M3U, M3U8, CSV or XSPF file you exported.",
  "In der Datei stehen keine Titel. Prüfe, ob es die richtige Datei ist.": "The file holds no tracks. Check that it is the right file.",
  "In der Datei stehen mehr als {n} Titel. Teile die Liste in mehrere Dateien.": "The file holds more than {n} tracks. Split the list into several files.",
  "Die CSV-Datei braucht eine Spalte für den Titel (z. B. „Title“ oder „Track Name“) und eine für den Künstler (z. B. „Artist“). Gefunden: {columns}.":
    "The CSV file needs a column for the title (for example “Title” or “Track Name”) and one for the artist (for example “Artist”). Found: {columns}.",
  "Die CSV-Datei ist beschädigt und lässt sich nicht lesen. Exportiere sie noch einmal.": "The CSV file is damaged and cannot be read. Export it again.",
  "Die XSPF-Datei ist kein gültiges XML. Exportiere sie noch einmal.": "The XSPF file is not valid XML. Export it again.",
  "Die XSPF-Datei enthält eine DOCTYPE-Angabe, die audium aus Sicherheitsgründen nicht liest. Exportiere sie noch einmal.":
    "The XSPF file contains a DOCTYPE declaration, which audium does not read for security reasons. Export it again.",
  "Importierte Playlist": "Imported playlist",
  "{found} von {total} gefunden": "{found} of {total} found",
  "{n} davon bitte prüfen": "{n} of them need a check",
  "Bitte prüfen": "Please check",
  "Alle wählen": "Select all",
  "Alle abwählen": "Deselect all",
  "Diese Titel sind anders geschrieben als in der Datei (z. B. „Remastered“) oder heißen gleich wie andere in mehreren Ordnern. Nimm den Haken weg, wenn es nicht der richtige Titel ist.":
    "These tracks are spelled differently from the file (for example “Remastered”) or share a name with others in several folders. Remove the tick if it is not the right track.",
  "Gefunden: {track}": "Found: {track}",
  "Nicht gefunden: {n}": "Not found: {n}",
  "Nicht gefundene Titel": "Tracks not found",
  "Sicher gefunden: {n}": "Found for sure: {n}",
  "Sicher gefundene Titel": "Tracks found for sure",
  "Kein Titel gefunden. Prüfe, ob die Datei zu deiner Bibliothek passt: Künstler und Titel müssen so in den Tags stehen wie in der Datei.":
    "No track found. Check that the file fits your library: artist and title must be in the tags as they are in the file.",
  "Andere Datei": "Another file",
};

Object.assign(en, enPlaylistImport);
