// English texts of the artist picture dialog, its credit and the Wikimedia switch. They sit apart
// from en.ts because the screens that use them load later: the file is added (Object.assign onto en) when
// one of them is loaded, and the start of the app does not carry it.
import { en } from "./en";

export const enArtistImages: Record<string, string> = {
  "Sonst nimmt audium keine Verbindung nach außen auf: keine Telemetrie, keine Update-Prüfung. Cover kommen aus den Musikordnern, fehlende auf Wunsch aus dem Cover Art Archive; Künstlerbilder auf Wunsch von Wikimedia Commons.":
    "Otherwise audium makes no outgoing connections: no telemetry, no update check. Covers come from the music folders, missing ones from the Cover Art Archive if you want them; artist pictures from Wikimedia Commons if you want them.",
  "Künstlerbild: {name}": "Artist picture: {name}",
  "Entfernt: für diesen Künstler wird kein Bild mehr gesucht.": "Removed: no picture is looked up for this artist any more.",
  "Ein Bild, das ein Admin hochgeladen hat.": "A picture an admin uploaded.",
  "Die Datei artist.jpg aus dem Künstlerordner.": "The file artist.jpg from the artist folder.",
  "Ein Bild von Wikimedia Commons.": "A picture from Wikimedia Commons.",
  "Kein eigenes Bild: es wird das Cover des neuesten Albums gezeigt.": "No picture of its own: the cover of the newest album is shown.",
  "Die Bildsuche ist ausgeschaltet (Einstellungen > Schnittstellen).": "The picture search is switched off (Settings > Interfaces).",
  "Dieser Künstler wurde noch nicht gesucht.": "This artist has not been looked up yet.",
  "Die letzte Suche ist fehlgeschlagen und wird später wiederholt.": "The last search failed and will be repeated later.",
  "Der Künstler ist nicht sicher bestimmt: keine MusicBrainz-ID in den Tags und kein eindeutiger Treffer.":
    "The artist is not known for sure: no MusicBrainz ID in the tags and no clear match.",
  "MusicBrainz verweist auf keinen Wikidata-Eintrag.": "MusicBrainz links to no Wikidata item.",
  "Das Bild bei Wikimedia Commons darf nicht verwendet werden (Lizenz, Größe oder Format).":
    "The picture at Wikimedia Commons cannot be used (licence, size or format).",
  "Wikidata hat kein Bild für diesen Künstler.": "Wikidata has no picture for this artist.",
  "Künstlerbild gespeichert": "Artist picture saved",
  "Künstlerbild entfernt": "Artist picture removed",
  "Das Bild wird wieder automatisch gesucht": "The picture is looked up automatically again",
  "Foto:": "Photo:",
  "Künstlerbild entfernen?": "Remove the artist picture?",
  "Das Bild von {name} wird entfernt und es wird keins mehr gesucht. Eine Datei artist.jpg im Musikordner bleibt unberührt, wird aber nicht mehr gezeigt.":
    "The picture of {name} is removed and none is looked up any more. A file artist.jpg in the music folder is left alone, but not shown any more.",
  "Das Künstlerbild konnte nicht geladen werden.": "The artist picture could not be loaded.",
  "Bild hochladen": "Upload picture",
  "Wieder automatisch suchen": "Search automatically again",
  "JPEG, PNG oder WebP, bis 10 MB. Das Bild wird auf dem Server gespeichert; die Musikdateien und -ordner werden nicht verändert.":
    "JPEG, PNG or WebP, up to 10 MB. The picture is kept on the server; the music files and folders are not changed.",
  "{n} Künstler haben ein Bild von Wikimedia Commons.": "{n} artists have a picture from Wikimedia Commons.",
  "Für {n} Künstler gibt es kein sicheres Bild; sie werden nach sechs Monaten noch einmal geprüft.":
    "There is no sure picture for {n} artists; they are checked again after six months.",
  "Bei {n} Künstlern ist die Suche fehlgeschlagen; sie wird wiederholt.": "The search failed for {n} artists; it will be repeated.",
  "Von Hand: {n} hochgeladen, {m} entfernt.": "By hand: {n} uploaded, {m} removed.",
  "Läuft: noch {n} Künstler offen.": "Running: {n} artists still to go.",
  "Alle Künstler werden neu geprüft": "All artists are being checked again",
  "Die Bildsuche läuft": "The picture search is running",
  "Wikimedia Commons: Bilder der Künstler": "Wikimedia Commons: pictures of the artists",
  "Holt zu jedem Künstler, den audium sicher bestimmen kann, das Bild von Wikimedia Commons (über Wikidata). Gesendet werden nur MusicBrainz-IDs und Dateinamen, nichts über die Nutzer. Etwa eine Anfrage pro Sekunde. Es zählt nur ein sicherer Treffer; sonst bleibt das Albumcover. Autor und Lizenz stehen auf der Künstlerseite. Ein hochgeladenes Bild und eine Datei artist.jpg im Künstlerordner haben Vorrang.":
    "Fetches the picture from Wikimedia Commons (via Wikidata) for every artist audium can identify for sure. Only MusicBrainz IDs and file names are sent, nothing about the users. About one request per second. Only a sure match counts; otherwise the album cover stays. Author and licence are shown on the artist page. An uploaded picture and a file artist.jpg in the artist folder come first.",
  "Dafür muss auch die Verbindung zu MusicBrainz an sein (oben).": "The connection to MusicBrainz must be on as well (above).",
  "Für neue Künstler automatisch": "Automatic for new artists",
  "Aus: Die Suche läuft nur, wenn du sie hier startest.": "Off: the search runs only when you start it here.",
  "Bilder jetzt suchen": "Search pictures now",
  "Fragt nur Künstler ohne Bild. „Alle neu prüfen“ fragt auch die ohne sicheren Treffer noch einmal.":
    "Asks only artists without a picture. “Check all again” also asks those without a sure match once more.",
  "Alle neu prüfen": "Check all again",
};

Object.assign(en, enArtistImages);
