// English texts only the app shows (the device's own music, ...), keyed by the German text like
// en.ts. Apart from en.ts so the web build, which never shows them, does not load them: i18n.svelte.ts
// adds them only in the app build.
export const enApp: Record<string, string> = {
  // The mixed library of the device's music and the server's (mixedSource.ts, ticket "gemeinsame Bibliothek").
  "Liegt auf diesem Gerät": "Lies on this device",
  "Alles": "Everything",
  "Nur dieses Gerät": "This device only",
  "Lokale Titel liegen nur auf diesem Gerät. Auf anderen Geräten werden sie nicht angezeigt oder gespielt.":
    "Local tracks lie on this device only. On other devices they are not shown or played.",
  "In eine Playlist auf diesem Gerät passen nur Titel von diesem Gerät.": "Only tracks of this device fit into a playlist on this device.",
  "Gerät und Server zusammen zeigen": "Show device and server together",
  "Bibliothek und Suche zeigen die Musik dieses Geräts und des Servers in einer Liste. Titel vom Gerät gehen nie zum Server; in einer Playlist des Servers steht nur ein Platzhalter ohne Titel und Namen.":
    "Library and search show this device's music and the server's in one list. Tracks of the device never go to the server; a playlist of the server holds only a placeholder, without title or names.",
  "Eigenes Bild wählen": "Choose your own picture",
  "Das Bild bleibt auf diesem Gerät. Deine Musikdateien werden nicht verändert.": "The picture stays on this device. Your music files are not changed.",
  "Das Bild bleibt auf diesem Gerät.": "The picture stays on this device.",
  "Das Bild ist zu groß. Wähle eines unter 10 MB.": "The picture is too big. Choose one under 10 MB.",
  "Diese Datei lässt sich nicht als Bild lesen. Wähle ein JPG-, PNG- oder WebP-Bild.":
    "This file cannot be read as a picture. Choose a JPG, PNG or WebP picture.",
  "audium darf dein Heimnetz nicht erreichen. Erlaube es in den Android-Einstellungen: Apps › audium › Berechtigungen › Geräte in der Nähe.":
    "audium may not reach your home network. Allow it in the Android settings: Apps › audium › Permissions › Nearby devices.",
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
  "Ohne Server und ohne Konto: Wähle einen Ordner mit deiner Musik. Einen audium-Server kannst du später dazu verbinden.":
    "No server and no account: choose a folder with your music. You can connect an audium server later.",
  "Oder mit einem audium-Server verbinden": "Or connect to an audium server",
  "Dieser Ordner lässt sich nicht lesen.": "This folder cannot be read.",
  "Die Musik des Servers. Deine Ordner, Playlists und Favoriten hier bleiben auf dem Gerät.":
    "The server's music. Your folders, playlists and favorites here stay on the device.",
  "Zum Server wechseln": "Switch to the server",
  "Spielt die Musik dieser Ordner statt der des Servers. Playlists und Favoriten bleiben getrennt, und nichts davon geht an den Server.":
    "Plays the music of these folders instead of the server's. Playlists and favorites stay apart, and none of it goes to the server.",
  "Zur Musik auf diesem Gerät wechseln": "Switch to the music on this device",
  "Zum Gerät wechseln": "Switch to this device",
  "Downloads": "Downloads",
  "Qualität": "Quality",
  "Original": "Original",
  "Hoch ({format} 256 kbit/s)": "High ({format} 256 kbit/s)",
  "Normal ({format} 128 kbit/s)": "Normal ({format} 128 kbit/s)",
  "Niedrig ({format} 64 kbit/s)": "Low ({format} 64 kbit/s)",
  "Alle Downloads löschen? Sie lassen sich danach wieder herunterladen.": "Delete all downloads? You can download them again afterwards.",
  "Alle Downloads sind gelöscht.": "All downloads are deleted.",
  "Die Downloads ließen sich nicht löschen.": "The downloads could not be deleted.",
  "Speicherplatz: {size}": "Storage: {size}",
  "Heruntergeladene Titel liegen in der App, nicht im Musikordner des Geräts.": "Downloaded tracks are kept in the app, not in the device's music folder.",
  "Alle Downloads löschen": "Delete all downloads",
  "Neue Downloads": "New downloads",
  "Niedriger braucht weniger Platz. Gilt für neue Downloads.": "Lower takes less space. Applies to new downloads.",
  "Nur über WLAN herunterladen": "Download only over Wi-Fi",
  "Im Mobilfunknetz wartet der Download, bis wieder WLAN da ist.": "On a mobile network, downloads wait until Wi-Fi is back.",
  "Lieblingssongs automatisch herunterladen": "Download favorite songs automatically",
  "Ein Herz lädt den Titel herunter, ohne Herz wird er wieder gelöscht.": "A heart downloads the track; without the heart it is deleted again.",
  "Automatische Downloads": "Automatic downloads",
  "Musik automatisch laden": "Load music automatically",
  "audium füllt den Platz im Hintergrund mit Musik, die dir wahrscheinlich gefällt, damit offline immer etwas da ist. Einmal pro Woche wird getauscht.":
    "audium fills the space in the background with music you will probably like, so there is always something offline. It is swapped once a week.",
  "Die automatischen Downloads sind aus. Die geladenen Titel werden gelöscht, sobald der Server erreichbar ist.":
    "Automatic downloads are off. The loaded tracks are deleted as soon as the server is reachable.",
  "Die automatischen Downloads ließen sich nicht leeren.": "The automatic downloads could not be emptied.",
  "Speicher dafür": "Space for it",
  "Zählt nicht zu deinen eigenen Downloads, die nie gelöscht werden.": "Does not count towards your own downloads, which are never deleted.",
  "{gb} GB": "{gb} GB",
  "Belegt: {size} von {limit}": "Used: {size} of {limit}",
  "Schon Gehörtes wird zuerst ersetzt. Geladen wird unter den Bedingungen der Einstellungen für neue Downloads.":
    "What you have already heard is replaced first. Loading follows the settings for new downloads.",
  "Leeren": "Empty",
  "Die automatischen Downloads sind aus und gelöscht.": "Automatic downloads are off and deleted.",
  "Die automatischen Downloads sind geleert. Sie füllen sich mit dem nächsten Wochentausch wieder.":
    "Automatic downloads are emptied. They fill again with the next weekly swap.",
  "Download entfernen": "Remove download",
  "Download entfernen ({done} von {n} geladen)": "Remove download ({done} of {n} loaded)",
  "Download von „{name}“ entfernt": "Download of “{name}” removed",
  "„{name}“ wird heruntergeladen": "Downloading “{name}”",
  "Der Download ließ sich nicht starten.": "The download could not be started.",
  "Download": "Download",
  "{percent} % heruntergeladen": "{percent} % downloaded",
  "{failed} fehlgeschlagen": "{failed} failed",
  "Heruntergeladen": "Downloaded",
  "Hier gibt es nichts herunterzuladen.": "There is nothing here to download.",
  "Der Download ließ sich nicht entfernen.": "The download could not be removed.",
  "{done} von {n} heruntergeladen, {failed} fehlgeschlagen": "{done} of {n} downloaded, {failed} failed",
  "Erneut versuchen ({failed} fehlgeschlagen)": "Try again ({failed} failed)",
  "Du bist offline – es werden nur heruntergeladene Titel angezeigt und gespielt.": "You are offline – only downloaded tracks are shown and played.",
  "Keine heruntergeladenen Titel mehr in der Warteschlange": "No downloaded tracks left in the queue",
  "Nicht heruntergeladen": "Not downloaded",
  "Das ist nicht heruntergeladen.": "This is not downloaded.",
  "Offline geht das nicht. Versuch es wieder, wenn der Server erreichbar ist.": "This does not work offline. Try again when the server can be reached.",
  "{have} von {n} Titel": "{have} of {n} track",
  "{have} von {n} Titeln": "{have} of {n} tracks",
  "nur {n} Titel|eins": "only {n} track",
  "nur {n} Titel": "only {n} tracks",
  "Noch kein Album ist ganz heruntergeladen. Filtere, um auch teilweise heruntergeladene Alben zu sehen.":
    "No album is fully downloaded yet. Filter to see partly downloaded albums too.",
  // The welcome assistant (routes/Welcome.svelte, lib/welcome.ts)
  "Wie möchtest du starten?": "How do you want to start?",
  "Ordner mit Musik wählen": "Choose a folder with music",
  "Mit deinem Server verbinden": "Connect to your server",
  "Schritt {n} von {total}": "Step {n} of {total}",
  "audium spielt deine eigene Musik: privat, ohne Konto bei anderen und ohne Telemetrie.":
    "audium plays your own music: private, with no account anywhere else and no telemetry.",
  "Du hörst sie direkt von diesem Gerät oder von deinem eigenen audium-Server.": "You listen to it right from this device or from your own audium server.",
  "Nur auf diesem Gerät": "Only on this device",
  "Du wählst einen Ordner mit Musik. Keine Anmeldung, keine Server-Adresse.": "You choose a folder with music. No sign-in, no server address.",
  "Mit meinem Server verbinden": "Connect to my server",
  "Du hörst die Musik deines audium-Servers, mit allen Funktionen. Dafür brauchst du einen audium-Server.":
    "You listen to the music of your audium server, with all features. For this you need an audium server.",
  "Einen Server kannst du auch später dazu verbinden, ohne die Musik auf diesem Gerät zu verlieren.":
    "You can connect a server later too, without losing the music on this device.",
  "So richtest du einen Server ein": "How to set up a server",
  "audium liest den Ordner nur und ändert nichts an deinen Dateien.": "audium only reads the folder and changes nothing in your files.",
  "Gleich fragt dich dein Gerät, ob audium Musik und Audio lesen darf. Ohne das kann audium deine Dateien nicht sehen. Danach fragt es nach Bildern: die brauchst du nur für ein cover.jpg im Ordner.":
    "Your device will ask next whether audium may read music and audio. Without it, audium cannot see your files. Then it asks about pictures: you only need them for a cover.jpg in the folder.",
  "In diesem Ordner liegen die Downloads von audium. Wähle einen Ordner mit deiner eigenen Musik.":
    "audium's downloads are kept in this folder. Choose a folder with your own music.",
  "Diesen Ort kann audium nicht als Ordner lesen. Wähle einen Ordner im internen Speicher oder auf der Speicherkarte.":
    "audium cannot read this place as a folder. Choose a folder in the internal storage or on the memory card.",
  "Speicherkarte nicht verfügbar – einstecken und neu scannen": "Memory card not available – insert it and scan again",
  "Ordner nicht erreichbar – wieder verbinden und neu scannen": "Folder not reachable – connect it again and scan again",
  "Wenn du einen Ordner hinzufügst, fragt dein Gerät nach Zugriff auf Musik und Audio. Den braucht audium, um deine Dateien zu sehen. Auf Bilder fragt es noch einmal: Die brauchst du nur für ein cover.jpg im Ordner.":
    "When you add a folder, your device asks for access to music and audio. audium needs it to see your files. It asks about pictures once more: you only need those for a cover.jpg in the folder.",
  "Ohne Zugriff auf Bilder zeigt audium nur Cover, die in den Musikdateien stehen, kein cover.jpg oder folder.jpg aus den Ordnern.":
    "Without access to pictures, audium shows only covers inside the music files, no cover.jpg or folder.jpg from the folders.",
  "Zugriff auf Bilder erlauben": "Allow access to pictures",
  "audium prüft den Zugriff und startet den Scan …": "audium is checking access and starting the scan …",
  "Die Adresse, unter der du audium im Browser öffnest, mit Port, z. B. 192.168.1.5:8091 oder https://musik.example.org.":
    "The address where you open audium in the browser, with the port, e.g. 192.168.1.5:8091 or https://music.example.org.",
  "Verbinden": "Connect",
  "Es wurde kein Ordner gewählt. Wähle einen Ordner mit Musik, um zu beginnen.": "No folder was chosen. Choose a folder with music to begin.",
  "Benutzername oder Passwort falsch. Prüfe beides und versuch es noch einmal.": "Wrong username or password. Check both and try again.",
  "Der Server antwortet nicht. Prüfe die Adresse (mit Port, z. B. 192.168.1.5:8091) und ob dieses Gerät im selben Netz wie der Server ist. Von unterwegs braucht es HTTPS oder ein VPN.":
    "The server does not answer. Check the address (with the port, e.g. 192.168.1.5:8091) and whether this device is on the same network as the server. From outside it needs HTTPS or a VPN.",
  "Unter dieser Adresse läuft kein audium. Prüfe Adresse und Port (audium nutzt meist 8091).":
    "No audium runs at this address. Check the address and port (audium mostly uses 8091).",
  "Einführung": "Introduction",
  "Willkommens-Assistent": "Welcome assistant",
  "Zeigt noch einmal, wie du audium startest: mit der Musik auf diesem Gerät oder mit deinem Server.":
    "Shows again how to start audium: with the music on this device or with your server.",
  "Assistent öffnen": "Open the assistant",
};
