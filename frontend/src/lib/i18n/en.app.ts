// English texts only the app shows (the device's own music, ...), keyed by the German text like
// en.ts. Apart from en.ts so the web build, which never shows them, does not load them: i18n.svelte.ts
// adds them only in the app build.
export const enApp: Record<string, string> = {
  "Ohne Zugriff auf Musik und Audio kann audium deine Musik nicht lesen.": "Without access to music and audio, audium cannot read your music.",
  "Dieser Ordner liegt in einem anderen oder enthält einen, die du schon hast.": "This folder is inside another one you have, or contains one.",
  "Gerade läuft ein Scan. Versuch es danach noch einmal.": "A scan is running. Try again after it.",
  "Der Scan läuft. Die Bibliothek füllt sich nach und nach.": "The scan is running. The library fills bit by bit.",
  "Scan läuft …": "Scanning …",
  "audium liest die Ordner nur und ändert nichts an deinen Dateien.": "audium only reads the folders and changes nothing in your files.",
  "Noch kein Ordner.": "No folder yet.",
  "Mit einem Server verbinden": "Connect to a server",
  "Zurück zur Anmeldung. Deine Ordner bleiben hier gespeichert.": "Back to the sign-in. Your folders stay saved here.",
  "Gerätemodus verlassen": "Leave device mode",
  "Musik auf diesem Gerät": "Music on this device",
  "Ohne Server und ohne Konto: Wähle einen Ordner mit deiner Musik. Einen audium-Server kannst du später dazu verbinden.": "No server and no account: choose a folder with your music. You can connect an audium server later.",
  "Oder mit einem audium-Server verbinden": "Or connect to an audium server",
  "Dieser Ordner lässt sich nicht lesen.": "This folder cannot be read.",
  "Die Musik des Servers. Deine Ordner, Playlists und Favoriten hier bleiben auf dem Gerät.": "The server's music. Your folders, playlists and favorites here stay on the device.",
  "Zum Server wechseln": "Switch to the server",
  "Spielt die Musik dieser Ordner statt der des Servers. Playlists und Favoriten bleiben getrennt, und nichts davon geht an den Server.": "Plays the music of these folders instead of the server's. Playlists and favorites stay apart, and none of it goes to the server.",
  "Zur Musik auf diesem Gerät wechseln": "Switch to the music on this device",
  "Zum Gerät wechseln": "Switch to this device",
};
