# Changelog

All notable changes to audium are listed here. Versions follow [semantic versioning](https://semver.org/); while audium is 0.x, a new minor version (0.2, 0.3, ...) may need you to read this file before updating, bug-fix releases (0.1.1, ...) never do.

Images: `ghcr.io/mushroom-media/audium:<version>` for linux/amd64 and linux/arm64.

## [Unreleased]

### Updating
- `docker compose pull && docker compose up -d` as usual. Database migrations: 0036 adds the column `saved` to playlists and renames existing Mix der Woche playlists, 0037 adds the table `bookmarks`, 0038 adds the table `album_online_covers`; audium saves a copy of the database in `data/backups/` first.

### Added
- **Missing album covers from the web** (Settings > Interfaces, off by default): audium looks for covers of albums that have none at MusicBrainz and the Cover Art Archive and takes sure matches only (the release id in the tags, else a search with exactly one hit of the same title, album artist and number of tracks). A cover from the music folder, the files or an admin always comes first. It runs on request or for new albums by itself, shows its progress and a list "Ohne Cover" with the reason per album, can be cancelled, and leaves an album alone once an admin removed its fetched cover. The album page names the source. New admin endpoints `GET /api/v1/admin/album-covers`, `POST .../scan`, `POST .../cancel`, `GET .../missing`; the setup assistant offers the switch.
- **Popular tracks** at the top of an artist page: the most played tracks of the artist that are in your library (up to five, ten with "Show more"). They come from the plays at ListenBrainz (it needs the switch of the similar artists in Settings > Radio & Mixes, which already fetches them), and the list is filled up to ten with the tracks played most on your own server (at least one play). With fewer than three tracks there is no section. New endpoint `GET /api/v1/artists/{id}/top-tracks`; the Subsonic call `getTopSongs` gives the same list (at most ten, empty below three tracks) instead of filling up with unplayed tracks.
- The menu of an album and of a playlist (the three dots) has an **Info** entry (artist, year, tracks and length; owner, visibility and description). An artist's menu has it too where the server's artist data is not available (offline, own music).
- Audiobooks in the web player: the menu item **Hörbücher** with all books and **Weiterhören** (the books you started, continuing where you left off), the start page chips **Alles | Musik | Hörbücher** (remembered per user), and book covers shown in portrait with a "Hörbuch · Autor" line in mixed lists. A book plays with 30 seconds back and forward instead of shuffle and repeat (no heart), chapter marks on the seek bar and a chapter list, a sleep timer (minutes, or until the end of the chapter), and audium remembers the place (shared with the Subsonic bookmarks). Einstellungen > Wiedergabe: **Hörbücher anzeigen** hides the menu item and the start page section.
- Bookmarks in the Subsonic API (`createBookmark`, `getBookmarks`, `deleteBookmark`): apps can save the place in an audiobook and continue from it on another device. One bookmark per user and track.

### Changed
- Audiobooks stay out of the music features: mixes (Mix der Woche, Noch nie gehört), radio suggestions, "Wieder reinhören", auto-playlists, charts and their matching, listening statistics, Rewind, the Subsonic album lists "recent" and "frequent", and what audium learns about your taste. They are no longer analysed (tempo, mood, sound fingerprint), and analysis the book already has is no longer used. No database change.
- Settings > Bibliothek: each library folder has a choice "Musik" or "Hörbücher", when you add it and afterwards. The welcome assistant offers it for every folder it adds (`audiobooks` on `POST /admin/setup/complete`). No database change.
- "Mix der Woche" is called just that, with a general description ("Jede Woche ein neuer Mix nach deinem Geschmack"), no longer with its genre. The mix is on Entdecken first and joins the playlist list only when you tap its heart (tap again to take it out). The mixes that exist now were hidden from the list by the update; heart them to bring them back.
- Playlists that audium makes for you (Rewind, Mix der Woche) say "von audium" instead of "von dir".
- Adding tracks to a playlist: when some are in it already, audium asks whether to add them again anyway or to skip the duplicates. The API takes `duplicates: "skip"` on `POST /playlists/{id}/items` and answers `POST /playlists/{id}/items/duplicates`; without it nothing changes for apps.
- Wide screens: in the sidebar the playlist that is playing is bold and in the highlight colour.
- Apps: the ring of the download symbol is thicker, so the progress can be seen, and keeps its width when the download is through.
- Apps: the pictures of the artists of downloaded tracks are downloaded too (in the background, with the covers), so the artist pages show them offline. An artist without a picture of its own keeps showing the newest album cover. No server change.

### Fixed
- App offline: a downloaded playlist shows who it is by ("von Anna", "von dir", "von audium") instead of just "von". Playlists downloaded before this get it the next time the server answers.
- App offline: an album card says "1 of 12 tracks" only when tracks of it are really missing; an album counts as downloaded when all its tracks came one by one, with playlists and the like (its size is learnt while online).
- Closing the menu of a track (the three dots) on a phone by tapping next to it no longer also plays the track under your finger.
- Android app: "previous" on a Bluetooth device or in the notification goes back through the queue. It restarted the current track every time after a step back, because the playback service kept no track before the one it stood on.
- Now playing: when you skip quickly, the backdrop changes only once the next cover has loaded, instead of fading empty layers in and out. The rest of the screen does not wait for any cover.

## [0.2.14] - 2026-12-23

### Updating from 0.2.13
- `docker compose pull && docker compose up -d` as usual. A database migration (0035) adds one empty table (`track_popularity`); audium saves a copy of the database in `data/backups/` first. Nothing is asked or sent unless the source "Ähnliche Künstler (ListenBrainz)" is on.

### Changed
- Entdecken has a new order: "Gerade passend" first, then "Für dich erstellt" (replaces "Diese Woche"; it holds "Noch nie gehört" and "Wieder reinhören"), then genres, countries, decades and the other sections. Each of them shows at most six entries, on phones and on wide screens alike, with "Alle anzeigen" when there are more. Countries and decades have a page with all entries. No database change.

### Added
- "Mix der Woche": every Monday early in the morning (from 4 o'clock, server time) each user gets a playlist of 30 tracks that fit their taste, replaced the next week. It comes from your plays and favourites: about a fifth are tracks you know (favourites and ones you played often), the others are tracks you played once or never, preferably by artists you like. Every mix has one style, named in the playlist's name and description: a broad genre you play ("Mix der Woche: Rock"), and where the audio analysis has measured the tempo, the tempo you hear most in it ("Rock, schnelles Tempo"). Without audio analysis (arm64) it is the genre alone. It needs no internet. Its tracks cannot be changed by hand; a deleted mix comes back next Monday. Users who already have a listening history get their first mix at the first start after the update, not only on the next Monday. No database change.
- Audiobooks, first part (server only, nothing shows in the web UI yet). The scan now decides for every album whether it is an audiobook: it lies in a library folder marked as audiobooks, it has an `.m4b` file, or its genre is Audiobook (also "Hörbuch"). An admin can mark a library folder (`kind` on `POST` and `PATCH /api/v1/admin/roots`) and correct a single album by hand (`PUT /api/v1/albums/{id}/kind`; the scan then leaves it alone). Albums carry `kind` in the API. The scan reads the chapter marks of `.m4b` files; `GET /api/v1/tracks/{id}/chapters` lists them. Audiobooks still appear everywhere music does; keeping them out of mixes, charts and statistics, remembering where you stopped, and the pages for them follow in the next versions. Existing `.m4b` files are read once more at the next scan to find their chapters. Database migration 0034 adds the columns `kind` (library folders, albums), `kind_manual` (albums) and `chapter_count` (tracks) and the table `chapters`; everything that exists is music until the scan says otherwise.

- Apps: automatic downloads (Settings > Downloads > Automatic downloads, per device, off by default). You choose a space of 1, 2, 5 or 10 GB; the app fills it in the background with tracks you will probably like, about 70 % familiar (mixes, radios to what you play most) and 30 % to discover, so there is always music offline. Tracks you already have downloaded are never loaded twice, and your own downloads and downloaded favorites are never touched or counted against the space. Once a week the tracks you have played are swapped for new ones; the app does this while it runs. Offline they are simply part of the library. A button empties them. The server picks the tracks (`POST /api/v1/discover/auto-downloads`). The app's own database gets a small migration (7) that remembers which of them were played; it is backed up first as always.
- Popularity of every track from ListenBrainz (plays and listeners), stored for later features such as top songs of an artist, quiz and radio. It uses the switch of the similar artists (Einstellungen > Radio & Mixe), runs in the background and sends only MusicBrainz ids, never names. Einstellungen > Radio & Mixe shows how many percent of the tracks have a value.

## [0.2.13] - 2026-12-22

### Updating from 0.2.12
- `docker compose pull && docker compose up -d` as usual. A small database migration (0032) adds one column to the artists (when ListenBrainz was asked for the country); a second one (0033) merges the mixes of the mood playlists into the playlists (see Changed): what you saved or took out under a mix moves to its playlist. audium saves a copy of the database in `data/backups/` first. Nothing is asked or sent until you switch on a connection.

### Added
- Two new playlists from the audio analysis, "Morgens" and "Abends". Entdecken shows the one that fits the hour (5 to 11 o'clock, 17 to 23 o'clock) under "Gerade passend". Like the other mood playlists they need the audio analysis (x86_64) and are suggested to the admin first.
- Entdecken > Länder: every country with enough artists in your library (20 tracks or more) has the automatic playlist "Musik aus Schweden" with the tracks of the artists from there, next to the charts of that country. Countries without charts get a tile too. Only tracks the artist plays as the main artist count, not guest appearances (feat.). It is published for everyone at once and follows the countries of the artists: a country set by hand, a new answer of MusicBrainz or ListenBrainz, or a country taken back makes the playlist anew. It needs the artists' countries (the MusicBrainz connection under Einstellungen > Schnittstellen, ListenBrainz below, or by hand on the artist page); admins see how on a country's page while there is no such playlist.
- Country of origin from ListenBrainz, its own switch under Einstellungen > Schnittstellen ("ListenBrainz: Herkunftsland der Künstler"), off by default. It asks labs.api.listenbrainz.org for the country of artists MusicBrainz names none for, which also covers artists whose area at MusicBrainz is only a city or a region. Only MusicBrainz ids are sent, never a name. A country set by hand and one from MusicBrainz always come first. Server: the setting `listenbrainz_country`, `country_source` can now be `listenbrainz`, `GET /admin/interfaces` counts the artists.
- Admins can delete another account under Settings > Users, after a confirmation. The account's playlists, favorites, history, devices, app passwords, logins and shares go with it; playlists of this account that were shared with others disappear for them as well. You cannot delete your own account, and the last active admin can never be deleted (the server enforces both). No database change.

### Fixed
- Apps: a downloaded track now always plays from its file on the device, also at home, not as a stream from the server, so it no longer breaks off when you leave the home network. A track that still streams when the server goes away (for example one that was downloaded while it played) goes on from the file at the same place; the downloaded tracks after it in the queue play from their files too. Offline, tracks that are not downloaded are skipped without a message each, and are greyed out in the queue; when no downloaded track is left, the playback ends with one message.
- Android app: when a playlist widget starts a playlist while the app is open or in the background, the player, queue and "Now playing" in the app now show the track that really plays, the same as the widget and the media controls. Before, the app could keep showing the track it played before.
- Now playing on the phone: swiping to the next or previous track no longer shows the old cover for a moment before the new one loads; the new cover glides in once it is there (at most 0.6 s later).
- Player: "Next" and "Previous" on a paused track now play the other track at once, instead of loading it paused.

### Changed
- "Jetzt läuft" can show a sound wave instead of the cover: Settings > Wiedergabe > "Jetzt-läuft-Bild" (per device, the cover stays the default). A tap on the picture switches between the sound wave and the cover, and the choice is kept. The bars follow the music live (web app and desktop app; not in the Android app and not in the browser on iPhone and iPad, where the cover stays). The big player view now loads when first opened. No database change.
- Mood playlists and their mixes are one playlist now (Party, Zur Ruhe kommen, Gute Laune, Indie, Dinner, and the other curated lists without a season). It holds all the list's tracks your library has, filled up to about 100 with tracks of your library that sound close to them; nothing tells the two kinds apart, and no song or album comes twice. It is made once and no longer changes every week: the added tracks stay when audium makes the playlists anew. Without audio analysis (arm64, switched off, not finished yet) genre, year and similar artists fill in; if even that finds too little, the playlist is the list alone, says so in its description and fills up in the next run after the analysis. The separate "... Mix" entries under Entdecken are gone; mixes you saved moved to the playlist (migration 0033), the tracks of the old mixes were added to it.
- Phones with a server: the tab that was called "Entdecken" (it starts with the search field) is now called "Suche", with the search icon, and is the second tab instead of the third.
- "Now playing": the lossless tag says only "Lossless", without the file format.
- Android app: the device appears in "Gerät steuern" under the phone's own (Bluetooth) name instead of "audium-App auf Android". A name chosen in Settings > Devices still comes first.
- Playlist import: the dialog is now a drop zone ("Datei hierher ziehen" or click to choose) that names the formats. A file can also be dropped on the Playlists page, and "Neue Playlist" has "Aus Datei importieren" and takes a dropped file too. A server older than 0.2.12 (it answers the import with "Method Not Allowed") now gets the hint to update instead of the bare error. No database change.

## [0.2.12] - 2026-12-21

### Updating from 0.2.11
- `docker compose pull && docker compose up -d` as usual. A small database migration adds the column for the release type and the tables for artist pictures; audium saves a copy of the database in `data/backups/` first. If the MusicBrainz connection for artists is on, every artist is asked there once more (one request each, about one per second), because the answer now also names the Wikidata item.

### Added
- Playlists as files. "Importieren" on the Playlists page takes a file you exported yourself, M3U/M3U8 (with paths or `#EXTINF` lines), CSV (the columns of Exportify for Spotify, TuneMyMusic and similar: title and artist) or XSPF, and matches it with your library: by artist and title (case, accents, "feat." and additions like "Remastered" do not matter, the same way the chart lists are matched), or by the last parts of a path, so a list made on another computer still finds its files. Before anything is saved it shows "34 von 40 gefunden": matches that are only a guess (another spelling, the same file name in several folders, another format of the file) can be ticked off, the tracks that were not found are listed, and the result is an ordinary private playlist of your own with the name from the file and the order of the file. Lists of several thousand tracks (up to 20,000, files up to 5 MB) match without waiting. It works without the internet and reads nothing but the file you choose: a path in the file is only a name to look for in the library, never opened. In the "…" menu of a playlist (own, shared or public), "Exportieren (M3U8)" saves it as UTF-8 M3U8 with `#EXTINF` lines and paths relative to the music folder (with the folder's name in front when there are several), and "Exportieren (CSV)" as artist, title, album and duration in seconds (UTF-8 with a mark, so Excel shows umlauts right; cells that a spreadsheet would run as a formula get a quote in front). The export is in the web UI only for now (the apps' web view cannot save files). Server: `POST /api/v1/playlists/import/preview` (the file as the body, `filename` as parameter; saves nothing), `POST /api/v1/playlists/import` and `GET /api/v1/playlists/{id}/export?format=m3u8|csv`. No database change.
- "Now playing" shows a small "Lossless · FLAC" tag (also ALAC and WAV/AIFF) under the album while a lossless file plays as it is, on desktop and phone, in the web UI and the apps. Nothing is converted then. It does not show when the stream is converted (a lower streaming quality, a format the browser cannot play), for lossy files, while another device plays, or for a downloaded copy that is not a FLAC or WAV file (downloads in a lower quality are converted). Nothing to set up and no database change: the tag follows the codec the scan already stores.
- Android app: the music on the device and on the server now show up together (library, albums, artists, titles, search, favorites, playlists), in the server's order. "Nur dieses Gerät" narrows it to the device (the lists then load without a server). Switch it off under Einstellungen > Musik auf diesem Gerät > "Gerät und Server zusammen zeigen"; the old switch between the two stays. A track of the device has a small phone mark. An album or artist that the device has under the same name as the server (artist and title, case, accents and a leading "The" do not matter) is shown once, as the server's; tracks of such an album are not listed twice. Single tracks are not compared, and titles of the device never go to the server. Tracks of the device can be put in a playlist of the server: the server keeps only a placeholder (a position and a code that says nothing about the track) that only that device resolves; other devices, the web UI and Subsonic apps do not see it, and the app tells you once per playlist. Playlists of the device stay on the device and are listed next to the others. Favorites and plays of device tracks stay on the device.
- Server: playlist items can be placeholders (`local_refs` in `POST /api/v1/playlists` and `.../items`, `placeholders=true` on `GET .../items`, `GET /playlists` and `GET /playlists/{id}`). Only the user who added one gets it back; counts, times and Subsonic never include them. A small database migration (0031) lets an item have no track; audium saves a copy of the database first.
- Artist pictures from Wikimedia Commons, only for sure matches (Einstellungen > Schnittstellen, off by default, needs the MusicBrainz connection too): audium makes the artist certain first (MusicBrainz id from the tags, or a name that exactly one MusicBrainz artist has and the library's albums confirm), takes the picture Wikidata names for it from Commons if it is freely licensed (CC BY, CC BY-SA, CC0, public domain) and big enough, and shows author and licence on the artist page and to Subsonic apps. Nothing sure, no picture: the album cover stays. It starts by hand ("Suchen", "Alle neu prüfen") or by itself for new artists; "no sure match" is asked again after six months.
- Admins can upload a picture for an artist or remove it from the "…" menu of the artist ("Künstlerbild"). An uploaded picture comes before everything and is never replaced by the lookup; removing it also stops the lookup for that artist and hides an `artist.jpg` (the music folder is not touched) until "Wieder automatisch suchen" or a new upload.
- Server side of automatic downloads for the apps: `POST /api/v1/discover/auto-downloads` (`limit_mb`, `exclude`: what the app has downloaded) answers with a list of tracks that fits the space, never twice and never what the app has already. About 70 % are familiar (mixes and radios to what you play most), 30 % to discover (tracks you never played); with little listening so far it is filled with charts, the newest and random tracks. The apps use it in a later release.
- A page with all your playlists (Lieblingssongs, your own, shared ones and saved mixes): "Show all" on the start page, or the heading "Playlists" in the sidebar.
- The scan reads the MusicBrainz release type of an album (`RELEASETYPE` or "MusicBrainz Album Type": album, live, compilation, remix, ...) and keeps it with the album. Lists such as the charts use it to pick the original recording rather than a live, remix or best-of version, besides the album name as before. Libraries get it by themselves: the next scan reads the tags of every album once more, which takes about as long as a first scan of the tags.

### Changed
- Android app, home screen widgets: they now work with only music on the device, with no server and no network. The playlist widget lists the playlists of the device (with their covers or designs) and plays the chosen one from the start (shuffled if shuffle is on in the app); the album widget shows another album of the device's library every day and opens it; the player widget shows the cover of a local track as well. When both the device and a server are set up, placing a playlist or album widget first asks "Dieses Gerät" or "Server", and the widget keeps that source whatever the app plays from later (a tap on an album of the other source switches the app to it first; the queue then ends, as with the source switch). With only one source set up nothing is asked. Widgets of the device say what is missing instead of failing (no music folder any more, nothing in the library, the playlist is gone, files not there because the memory card is out). Widgets of the device make no connection at all. The app keeps a small file `widgets.json` next to its library for this (names, covers and files of the playlists, the albums with a cover) and your music files are never touched. Not tried on a real phone yet.
- Android app, music on the device: the folder button opens the system's own folder dialog, so you can choose any folder of the internal storage or of a memory card, and several of them (and remove them again). A place without a path on the device (a cloud drive, say) is refused with a hint. A folder that is not there (card taken out) keeps its tracks in the library and says "Speicherkarte nicht verfügbar – einstecken und neu scannen"; nothing is deleted. The folder of audium's own downloads cannot be added as music. Before the system asks, the app says what it asks for: audio (needed), and pictures (only for a `cover.jpg` in a folder; without them the covers inside the files are used, and the settings say so). The folders are only read. Not covered: USB drives and other places that have no path (they need a different way of reading, a later ticket).
- Apps, music on the device: you can now set covers yourself. An album's menu has "Albumcover" (choose your own picture, or remove it to get the cover of the files or the folder back), and a playlist's cover can be a picture of your own or one of the built-in designs. The pictures stay on the device (they are made small like the scanned covers), they survive every rescan, and your music files are never changed. There is no online search for covers on the device: that mode makes no connection to the internet. A small database migration adds the columns; the app saves a copy of its database first.
- The shuffle button on playlist, mix, favorites and artist pages shows whether shuffle is on, also when the list is not playing. A tap on a list that is not playing switches shuffle (the setting this device remembers) and no longer starts it; "Play" then follows it. While the list plays, the button works as before. Album pages stay as they were: they always start in order and the button starts the album shuffled.
- Every playlist, mix, radio and album page has the same buttons under its title: play, shuffle, the heart (to save an audium playlist, or as an album favourite), download in the app, and the "…" menu always last. Radio, "New shuffle" and the like moved into that menu. The check button for saving an audium playlist is a heart now, like the one on albums.

### Fixed
- Android app, playlist widget: a changed cover of the playlist (a new picture, another built-in design, a cover that audium recalculated) now shows up on the widget without placing it again, also at one cell. The widget asks the server for the playlist when it is drawn again and whenever the app is opened (no schedule in the background); out of reach it keeps the cover it has. A widget of the device takes the changed cover from the device library as before and now keeps it. Not tried on a real phone yet.
- Now Playing no longer names the album or playlist while a song plays that you put into the queue yourself ("Play next", "Add to queue", a swipe in a list): the header shows "Now playing" for it, and the album or playlist is named again when its own tracks go on.
- Android app: a long press on an album, artist or playlist now opens its menu. The WebView sent no event for a finger held on a link, so the menu stayed shut there.
- Subsonic apps now show the built-in cover design of your own playlists (before: no cover). The web player sends the drawn design along when you choose it (`POST /api/v1/playlists/{id}/cover?preset=<1-25>`); a playlist that already had a design gets its image the next time you open it in the web player or the app. A playlist you never open again keeps showing no cover in Subsonic apps until you do. No database change.

## [0.2.11] - 2026-12-17

### Updating from 0.2.10
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). There is no database migration.
- Desktop apps update themselves once the app release is out.

### Added
- Playlists show a play button on their cover when you point at them (sidebar, start page, audium's playlists on Discover). A double click on a saved playlist or your favourite songs in the sidebar plays it, as for your own.
- audium's playlists have a check button in their head: save them to your library or take them out again.
- Your Rewind of the year stands under "Fits now" on Discover until 15 January, and in its first week also as a block of its own on the start page.
- Desktop and Android apps: a short welcome assistant opens at the very first start, before the sign-in page. In at most three screens it says what audium is (your own music, private, no account elsewhere, no telemetry) and lets you choose between "Only on this device" (no sign-in, no server address: you pick a music folder) and "Connect to my server" (server address and account, with an example and a note on where to get a server). Every screen has "Back" (except the first), "Skip" leads to the sign-in page as before, and a failed connection says what to check (the address with its port, the same network, HTTPS or a VPN from outside). It works with keyboard and screen reader (the heading of each new screen is read), in light and dark, on phones and desktop windows, in German and English. It is shown only once per device; apps that are set up already never see it by themselves. Settings > About > "Welcome assistant" opens it again. The web version has no such assistant.
- Artists have a country of origin. It comes from MusicBrainz with the genres below (the same request, so the switch "MusicBrainz: Genres der Künstler" now covers both; the artists already asked are asked once more), or an admin sets or corrects it by hand in the new "Info" entry of the artist's "…" menu; a country set by hand is never overwritten. The artist page shows it ("aus Schweden") with the country's name in the language of the user, and "Info" says where it comes from or, when it is missing, why and what to do. The artist page got its "…" button for that menu. Nothing is fetched while the switch is off.
- Artist pages show an artist's most voted genres from MusicBrainz (the top three, a link to the genre page where audium has one). It is a new connection to the outside, off by default: Einstellungen > Schnittstellen > "MusicBrainz: Genres der Künstler". When on, audium asks musicbrainz.org in the background, about one artist per second, with the artist's MusicBrainz id (for artists without one in their tags the name is looked up once). Nothing about the users is sent; artists without genres simply have none. The genres of your tags are unchanged.

### Changed
- Android widgets: the album, playlist and player widgets show the cover flush with the edge (no margin above, below and beside it). The player widget centers "Nothing played yet" and hides the "Previous" button while nothing has been played.
- Einstellungen > Musikordner opens at once: the totals are stored on the server (counted again when a scan ends) and the page shows what it showed last time while it loads. The same for the device's folders in the apps. "Scan now" switches to a running scan at the click, even if the server needs a moment.
- Discover shows placeholders while it loads, so nothing jumps as the sections arrive.
- audium's playlists no longer play tracks of one artist back to back. Charts and award lists keep their order.
- The playlist "Calm" ("Zur Ruhe kommen") is now "At Home" ("Zuhause").

### Fixed
- Android app: a phone that had played in the background for a long time could disappear from your other devices. The live connection now comes back by itself.
- Questions before something is deleted or removed are audium's own dialog, no longer a browser window ("tauri.localhost says ...").

### Updating from 0.2.10
- This version has a database migration (a copy of the database is saved to `data/backups/` first).

### Accessibility
- Playlists (for owners and editors) and the queue can be reordered without dragging: the track menu has "Move up", "Move down", "Move to the start" and "Move to the end", and the queue rows got a "…" button. The result is announced.

## [0.2.10] - 2026-12-16

### Updating from 0.2.9
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). There is no database migration.
- Desktop apps update themselves once the app release is out.

### Added
- Discover: four more curated playlists under "Moods": "Running: 7:00 pace", "Gym: Hip-Hop", "Gym: Rock" and "Southern Trap". Like the other mixes, each appears once your library has enough of its songs and lists only those.
- Rewind: from 6 December every user has a playlist "Rewind <year>" with their 50 most played tracks of the year (a play counts from half of the track; plays from Subsonic apps count). It is refreshed daily until 31 December and then stays; a year with fewer than 20 different tracks gets none. After an update in the new year, last year's Rewind is made once from the history. It is made on your server from your own history, has its own cover, and once deleted it stays deleted. To have the whole year, the play history now keeps all plays of the current year, also beyond 10,000 entries.
- A double click on one of your playlists in the sidebar plays it from the top (a single click still opens it), like "Play" in its menu.
- Android app: an `app-v*` release now includes a signed APK (`audium_<version>_android.apk`) for download. Android asks once to allow installs from your browser; the app does not update itself yet. Like the debug build, it may talk to your server over plain `http://` (many home servers have no HTTPS).

### Changed
- Playlist pages: the head has only play, shuffle and "…" (and the download status in the apps). Share, rule, edit or rename, description, delete and "Remove from my list" are in the "…" menu. The playlists and mixes audium makes have the same head now; saving one and everything an admin can do with it (publish, access, rename, cover, rule, removed tracks, hide or delete) are in their menu.
- No connection to the server (web player, installed web app, desktop and Android apps): the notice no longer stays for good. It hides by itself after a few seconds, or with a tap, a click or Enter; a small "Offline" mark stays until the server is back, and then "Connected again" shows for a moment (before, only the apps with downloads said so). The messages have a row of their own above the player and cover no control, screen readers announce them, and a gap of up to five seconds says nothing, also when audium starts. Android app: if the permission "Nearby devices" was refused, the notice that says where to allow it stays until tapped away.
- Android app: a long press no longer marks text (titles, names, headings, lists, tiles, the player, menus), so no handles and no "Copy" bar appear, as in other apps; the long press on tracks, albums, artists and playlists still opens audium's menu. Text fields stay markable, and so does what you may want to copy: the app password, server address, invite link and error messages. The browser, the installed web app and the desktop app are unchanged.

### Fixed
- Android app, widget playlist picker: your own playlists say "by you" ("von dir") instead of your user name, as in the app; shared ones say "by <name>", and TalkBack reads the same.
- Screen readers: the search and the library filter say how many hits there are, or that nothing was found. In the setup, "Weiter" and "Zurück" move the focus to the heading of the new step, and on narrow screens every step keeps its name (only the current one shows it).
- A cover an admin sets for an album now also counts for its tracks (player, lists, Subsonic apps), also for tracks without any cover of their own; before, only the album showed it. It shows at once on the playing and queued tracks. In the Android app the notification of the track that is playing follows with the next track.
- Android app, offline: the player widget and the media notification show the cover of a downloaded album from the download, not from the server, and the placeholder only if none was downloaded. Before, they stayed empty offline, and after the connection came back the widget kept the failure until the track changed; it now tries again on the next update.
- Contrast (4.5:1 and more, light and dark, phone and desktop): tracks whose file is missing and chart entries the library lacks are no longer just paler. The title is greyed with a readable colour and the row says "Datei fehlt" ("File missing"), also on a phone without a tooltip. The error above the player bar, the red "Reset" button in Settings and the "off" next to a switched-off radio source were too faint in the dark theme or while off; red texts are lighter in the dark and a little darker in the light theme.
- The Space key on a focused button, menu item, tab, switch or other control now presses that control, as it should; before, it toggled play/pause instead and the control did nothing. Without a control that uses Space in focus (and on links), Space is still play/pause.
- If one request for your playlists or favorites failed right after logging in (the server busy, a gap in the network), the playlists stayed empty until you reloaded: "Add to playlist" said "No playlists yet" and the share dialog did not open. audium now tries again a few times.
- First-run dialog: the progress bar of the first scan on the last step now has a name ("Scan running" or "Scan waiting"), so screen readers announce what it is. Settings > Library folders had it already.
- Narrow desktop windows (below 1280 px): the open queue lies over the page instead of squeezing it, so titles no longer break inside words and tables no longer scroll sideways. It closes when the keyboard focus moves into the page.
- Android app on Android 17: no connection to a server in the home network (an address like `http://192.168.…:8091`, a NAS name or Tailscale), and logging in again said "Server not reachable", while the phone's browser worked. Android 17 lets an app into the home network only with the permission "Nearby devices", and the app did not ask for it. It now asks before it connects, and if the permission is refused it says where to allow it (Android settings > Apps > audium > Permissions > Nearby devices). Allow it there too if the app stays offline although the server answers in the browser, for instance with a domain name that points into your home network. Widgets and headphone buttons cannot ask: open the app once after the update.

## [0.2.9] - 2026-12-12

### Updating from 0.2.8
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). Migration 0026 runs on start, after a backup in `data/backups/`.
- Desktop apps update themselves once the app release is out.

### Added
- Three Christmas playlists on Discover, under "Stimmungen": "Christmas for Kids" (mostly German songs), "Christmas Pop" and "Swinging Christmas". They list the songs your library has (from 10 on) and are suggested from 1 November to 27 December; search finds them all year. Playlists with a season get no weekly mix, so no other songs end up among the Christmas songs.
- Equalizer under Settings > Playback: on/off, presets (Flat, More bass, More treble, Speech, Loudness) and five sliders (60 Hz, 250 Hz, 1 kHz, 4 kHz, 12 kHz, ±12 dB each), usable with the keyboard and announced with their value. It applies to the device it is set on (headphones, laptop and hi-fi sound different) and is kept there, not in the account. Changes are heard at once, without a gap. Raised bands lower the whole by as much as they lift the loudest frequency, so nothing distorts; ReplayGain and the crossfade work as before. In the browser and the desktop app the music goes through Web Audio only while the equalizer is on (not in Safari on iPhone and iPad, where it would stop playback with the screen locked); in the Android app it is part of the playback service, so it keeps playing in the background and with the screen locked. The streams are now fetched with CORS (`crossOrigin`), which the server already allows for the apps' origins.
- Admins can give an auto-playlist (genres, decades, moods, charts, own rules; not the mixes, which are made anew all the time) a cover of its own: on the playlist's page, "Change cover" offers the 25 built-in designs and an own picture, and "audium's cover" goes back. The cover is the same for every user of the server and in every language, in the web, the desktop and Android apps and in Subsonic apps (a built-in design is uploaded as an image for them). It stays when the playlist is made anew (new tracks, a new design of audium's covers) or comes back later. Users without admin rights do not see the button, and the server refuses it to them. API: `POST`/`DELETE /api/v1/admin/autoplaylists/{id}/cover`. A database migration (0026) adds a table; nothing existing changes.
- Android app, playlist and album widget: both can be made as small as one cell. Then they show only the cover, with round corners: a tap plays the playlist or opens the album, and TalkBack reads "Plays <playlist>" or the album and its artist. From two cells on they look as before.

### Changed
- Android app, playlist widget: choosing the playlist when placing the widget now looks like audium (its colours, light or dark with the system, a top bar with close) instead of a plain Android list. Your saved playlists come first (your own, shared ones and saved mixes), then "More playlists" with audium's auto-playlists and mixes that you have not saved, each with its cover (or audium's placeholder), its name and whose it is ("audium" for audium's own). Loading, a server out of reach (with "Try again"), being logged out and having no playlists yet say what to do. English and German.
- Apps offline (Android and desktop): Library > Albums now shows only the albums that are downloaded whole. With a filter in the library, or in the search, albums of which only some tracks are downloaded show up too, and their card says how much of them is there ("3 of 12 tracks", or "only 3 tracks" for tracks downloaded alone, where audium cannot know the album's size). An emptied filter goes back to the whole albums. Online nothing changes, and artists, tracks and playlists offline stay as they were.

### Fixed
- Accessibility (WCAG 1.4.3 and 1.4.11): in "Now playing" the artist, album, times, the progress bar, the heart, "…" and the other buttons were hard to see over light or colourful covers (down to 1:1 over some), in the light and the dark theme. The blurred cover behind them is now fainter and this view has colours of its own: text has at least 4.5:1, buttons, focus rings and both parts of the progress and volume bars at least 3:1, over any cover.
- Android app, playlist widget: a playlist with one of the built-in cover designs showed only the placeholder, in the list for choosing the playlist and on the widget (also at one cell). Both now show the design, as the app does. The app draws the designs for the widget about ten seconds after its start, one at a time while it is idle (once, and again after an update that changes a design), so they work without the server too. A widget placed before this version keeps the placeholder until it is placed anew.
- Android app: after its page was loaded anew while the playback service ran, every event of the service (several a second while music played) left a warning "Couldn't find callback id" in the console: the events still went to the page that was gone. They now reach only the page that is there. Nothing visible went wrong, but the messages hid real ones.
- Phones and the Android app: a long swipe to the left on a track row could fail to put the track into the queue on a slow phone, which reports few finger moves. The swipe now counts where the finger is lifted, not where it was last reported to move; a finger pulled back before lifting puts nothing into the queue.
- Phones (WCAG 1.4.10): in Settings > Playback the streaming quality's list stuck out past the right edge of the screen and was cut off; it now fits the width. Settings > Playback is now part of the automatic accessibility and UI checks, which found it.
- Accessibility (WCAG 2.4.7): in "Change cover" of a playlist, the built-in designs showed no focus ring when reached with the keyboard.
- After uploading a playlist cover, the message said "Cover hochgeladen" in German also in the English UI; it now says "Cover uploaded".
- Android app: every start while the playback service held no queue reported an error in the console ("Cannot read properties of null (reading 'duration_ms')"). Nothing visible went wrong, but the error hid real ones; the start is now quiet.
- Phones (Android app, mobile browser, installed web app): without a server (the app's own music, or offline with downloads) the tab bar at the bottom has no "Discover" and so four tabs, but it kept room for five: "Profile" stood in the middle with an empty space at its right. The tabs now share the whole width, four or five of them, each at least 48 px wide and high.
- Accessibility (WCAG 4.1.2): the progress bar of a running scan in Settings > Library had no name for screen readers; it is now called "Scan running" (or "Scan waiting …").
- Android app, player widget: only a tap on the cover opened the player; a tap on the title, the artist or the free space opened just the start page. Now a tap anywhere on the widget except its buttons opens "Now playing" when a track is loaded (playing or paused) and the start page when nothing is, in the small and the large size; back, play/pause and next keep their own task. TalkBack names the widget "Open player: <title>" or "Open audium". Back (the gesture or the key) after that closed audium at once: it now closes "Now playing" first and shows the start page or the page that was open, and only the next back leaves audium. Back in the app now goes through every page and view it opened, one at a time, as in a browser, whether the app was open, in the background or not running.
- Android app: a swipe to the left on a track row did not put the track into the queue, on phones whose WebView reports the touch screen as able to hover (some Samsung phones, display scaling). The swipe now follows the finger itself, wherever the row is (playlists, albums, library, search, favourites, auto-playlists), and the short vibration at the threshold works in the app too (it lacked Android's permission to vibrate). Scrolling up and down and the system's back gesture stay as they were.
- A paused track lost its highlight in the list it plays from after the app or the page started anew: Android ends a paused app in the background, the desktop app restarts for an update only while paused, a browser tab gets reloaded. With shuffle on, or far down a long list, the list then showed only its number as playing elsewhere, and a tap started the track again from the start. The track now stays highlighted in its list, with its number instead of the playing bars, and a tap goes on where it was paused. Android, desktop apps and browser.
- Android app: its icon was Tauri's logo (blue and yellow circles) instead of audium's. Home screen, app overview, Settings > Apps and the install dialog now show audium's icon, as an adaptive icon that fits every mask (circle, squircle, square) and with a round variant; the small icon in the status bar and the playback notification is audium's bars in white. CI checks every APK for it.
- Android app (and web apps installed on an iPhone): the top bar lay behind the phone's status bar with the clock and battery, so settings, search and back could not be tapped. Every top bar now starts below the status bar, the library's and those of "now playing" and the queue included, and the start page's logo bar scrolls away completely. Phone browsers and the desktop apps look as before.
- Accessibility (WCAG 2.4.11, focus not hidden): moving back up a track list with Shift+Tab no longer leaves the focused row under the sticky column head; on phones the same for the top bar laid over the page and the floating top of the library, and a link in the top bar that scrolling pushed away comes back while it has the focus.
- Accessibility (WCAG 2.4.7): on phones the focus ring of a track's play button (on its cover) was hidden behind the cover.
- Accessibility: "Now playing" had a second banner landmark (its top row) for screen readers, and its album link was less than 24 px high (WCAG 2.5.8; on narrow phones too close to the artist link).
- Accessibility (WCAG 1.4.3): offline devices in "Control a device" were dimmed below a readable contrast; they are now shown in the fainter text colour, which still has 4.5:1.
- Phones: the player bar showed a hand cursor over its empty area when nothing was queued, though a tap there does nothing.
- Remote control: right after a page loaded, or while the connection to the server was being restored, the browser sometimes reported what it plays before the server knew it, which showed a failed request (404) in the browser console. It now waits until it is connected.
- Accessibility (WCAG 1.4.3, contrast): the example text in empty input fields (such as "e.g. 192.168.1.5:8091" for the server on the login page) used the browser's light grey. It now has a contrast of at least 4.5:1 in the light and the dark theme.

## [0.2.8] - 2026-12-09

### Updating from 0.2.7
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). Migrations 0024 and 0025 run on start, each after a backup in `data/backups/`.
- Albums keep their cover until a full rescan (Settings > Library > Read everything again) applies the new order (folder image first).
- Desktop apps update themselves once the app release is out.

### Added
- When another of your devices plays music and this one plays nothing, a strip above the player bar says so ("Playing on Living room PC: title – artist"). "Control" turns this device into its remote control at once; the device's name opens the list of all devices; × hides the notice until that device starts playing again. With several devices playing, the one that started last is shown. Web, desktop and Android apps.
- Album covers set by hand (admins): in the web UI, an album's "…" menu > "Change cover". Upload an image as the album's cover, look one up online (MusicBrainz and the Cover Art Archive, only when asked, sending only album title, artist and release id), take the one found, or remove it again. Such a cover comes first and survives every rescan; removing it brings back the cover from the folder or the files. The music files are never touched. Shown everywhere the album cover is, Subsonic apps included. Migration 0025 (automatic, with a backup). API: `POST /api/v1/albums/{id}/cover`, `POST .../cover/search`, `PUT .../cover/online`, `DELETE .../cover`.

### Changed
- Web UI: about 1.9 kB less JavaScript and 0.2 kB less CSS (gzip). The window buttons of the desktop app and the connection to the Android player were in the browser's files too, though only the apps use them.
- Album covers: an image in the album folder (`cover.jpg`, `folder.jpg`, … or the only image there) now comes before the covers embedded in the songs; without one the album shows the first embedded cover, without either none. Each song keeps its own embedded cover (a single on a sampler). Existing libraries get the new order with a full rescan (Settings > Library > Read everything again); until then albums keep their cover. Migration 0024 (automatic, with a backup).
- Apps without a server: a file moved or renamed on the device, also into another of its music folders, stays the same track. It keeps its place in playlists, its heart and its plays instead of leaving them as a new track. audium knows it again by its size, length and title; a copy next to the original is still a new track. A music folder removed in the app and added again later gets back the playlist places, hearts (also of albums and artists) and plays of its songs. Database version 5 (automatic, with a copy).

### Fixed
- Discover and Genres: the name and track count on genre, country and decade tiles were hard to read on covers that carry big text of their own. The picture is now blurred behind a darker layer, so the white text has a contrast of at least 4.5:1 on any picture.
- Accessibility (WCAG 2.5.8, target size): on phones the play button of a track row now lies on its cover instead of being an invisible 1 px stop for the keyboard; the A–Z strip is one 24 px wide strip to tap or drag instead of 27 tiny buttons; the button that shows the large cover, the album links in track rows and the "All albums"/"All genres" links are at least 24 px high.
- Apps with a server: an album or playlist that is downloading shows a ring that fills up, with the percentage, instead of "Downloading: 2 of 10"; failed tracks are still named. Track lists have a column of their own for "downloaded" (on phones next to the buttons), the same wherever the track was downloaded from. The "…" menu's download entries look like the other entries.
- Playlists: the star for "picked automatically" now stands after the title.

## [0.2.7] - 2026-12-08

### Updating from 0.2.6
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). No database migration. The new list mixes appear once audium has made its playlists anew in the background after the start.
- Desktop apps update themselves once the app release is out.

### Added
- Apps (Windows, macOS, Linux, Android): audium plays the music on the device itself, without a server and without an account. On the first start choose "Music on this device" and pick a folder (on Android: the phone's music, with the permission for music and audio). The library fills while the folder is scanned. Library, search, album and artist pages and playback work as with a server; what needs a server (Discover, mixes, radio, similar tracks, sharing, other devices) is left out. Settings > Music on this device adds and removes folders and scans again. audium only reads the folders and never changes your files.
- Apps without a server: playlists, favorite songs and albums, and the listening history (recently played on Home, statistics in your profile) are kept on the device. Playlists can be created, renamed, filled, reordered and deleted as with a server; sharing and auto-filled playlists need a server. A file moved or renamed on the device counts as a new track for now: it leaves playlists, favorites and the history.
- Apps with both: connect an audium server later (Settings > Music on this device > Connect to a server) without losing the device's library. With music folders and a server set up, a switch at the top chooses which one plays ("This device" / "Server"); each keeps its own playlists, favorites and history, and nothing of the device's music is sent to the server. Logging out of the server leaves the device's music, and "Music on this device" goes straight back to it without choosing the folders again.
- Apps with a server: Settings > Downloads shows the space downloads take, deletes them all, and sets the quality of new downloads (Original, or Opus at 256, 128 or 64 kbit/s) and, on Android, downloading only over Wi-Fi. Downloads are kept in the app's own storage, not in the device's music folder.
- Apps with a server: albums, playlists and single tracks can be downloaded for offline from their "…" menu (album and playlist pages now have one too); on Android also with a button on the page. Downloaded tracks and albums are marked in lists, and the page shows how far a download is. Favorite songs are downloaded by themselves and deleted again without the heart; Settings > Downloads turns that off.
- Apps offline: when the server cannot be reached, the app shows only what is downloaded (library, search, albums, artists, playlists, favorite songs) and plays it from the files, with the notice "You are offline – only downloaded tracks are shown". When the server answers again, "Connected again" and everything is there again, without a restart. Changes (playlists, favorites) wait for the server. A downloaded original in a format the app cannot play itself (WAV/AIFF, WMA, APE …) is downloaded converted in high quality, so it plays offline.
- Apps offline: covers of downloaded tracks are downloaded too and shown offline. Plays while offline are reported when the server answers again, with when they were, so recently played, statistics and the rewind count them (the server takes `played_at` on POST /history for that). Downloaded playlists and saved mixes follow the server: new tracks are downloaded, removed ones deleted, at the start and when the server is back. Mixes and auto-playlists can be downloaded from their "…" menu. If the app's password was revoked on the server, the app logs out at the next contact and deletes that server's downloads; until then it stays logged in offline without a time limit.
- Discover: every curated playlist (Oldschool Hip-Hop, Rock of the 90s, Party, Indie, …) gets a mix next to it, "Oldschool Hip-Hop Mix": about half of it the playlist's tracks, the other half tracks from your library that sound close to them, with no song twice and no artist taking over. A playlist that wanders between styles is split into groups, and each group gets its own neighbours. The mix is put together anew every week, the playlist stays as it is. It also appears when the library has too few of the list for the playlist itself (from about 10 tracks of the list and its artists), and without audio analysis (arm64) genre, year and similar artists fill it. Charts and award lists get no mix.
- Android app: three widgets for the home screen, each in a small and a larger size, light or dark with the system and labelled for TalkBack.
  - **Player:** cover, title and artist of what plays, with back, play/pause and next. It works without opening the app and shows the last track once the music has ended. Tapping the cover opens the player in the app.
  - **Playlist:** when placing it you choose one of your playlists, saved mixes, or a mix or auto-playlist of the server. A tap plays it straight away, shuffled if shuffle is on in the app.
  - **Album of the day:** another album with a cover from your library each day. A tap opens it in the app.
  - Logged out or without the server, a widget says so instead of staying empty. The widgets do not poll the server: the player follows the music, and the album changes once a day.

### Changed
- Discover is sorted anew. Genres, countries and decades are tiles with a picture (a country with its flag); a tile opens an overview page that looks the same for all of them, with the playlists by section, on a phone one row per section that scrolls sideways. A genre's page shows the whole genre, its genres (Rock: Brit-Rock, Punk, …) and their decades. "Charts & classics" is split: number ones, Grammy and Eurovision are "Charts", the curated playlists (Party, Indie, …) are "Moods", together with the moods of the audio analysis (Workout, Chill, …), which were "Mood & activity". Playlists such as "Rock of the 2000s" are no section of their own any more: they are on the pages of their decade and of their genre. Old links to these pages keep working.
- Web UI: the dialogs for a new playlist and for a track's details load when first opened (or in the background after the start), not with every visit: about 6.6 kB less JavaScript (gzip) before the first page shows.
- Desktop app: updates also arrive when the app is never closed. Once an update is downloaded and the app has not been used for about half an hour (nothing plays, the window is not in front, nobody types), it restarts into the new version on its own. It comes back as it was: the same page, window size and place, the queue at the same place (paused), and on Windows still minimized or behind other windows if it was ("now playing" opens again once the window is in front). On macOS and Linux the window may come to the front. While music plays, a dialog is open or someone types, it never restarts. As before, the short "Updated to …" notice follows.

### Fixed
- Android app: after a long pause, play on the headphones, a Bluetooth device, the notification or the lock screen goes on where the music stopped, without opening the app. The app now plays through a native Android playback service (a media session with its notification) instead of the web view, which Android froze or ended in the background. If Android has ended the app during the pause, play starts it again with the queue as it was. The service plays the following tracks by itself, gapless, also while the app is in the background. Crossfade is not available in the Android app for now.
- Android app: it builds again (the window and its permissions were set up for the desktop only).

## [0.2.6] - 2026-12-06

### Updating from 0.2.5
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). No database migration. audium makes its playlists anew in the background after the start; until then they show the old descriptions, and the mixes their greyed-out entries.

### Added
- Track lists on the desktop have a column head ("# · Title · Album · clock") that stays at the top while the list scrolls: albums, playlists, auto-playlists, "Never heard", Library > Tracks, favorite songs, radio and the tracks in the search. It sits on the same columns as the rows and is not shown on phones.

### Changed
- Shuffle is remembered on each device. "Play" on a playlist, auto-playlist, mix, favorite songs, the library or an artist plays shuffled when shuffle is on: the first track at random, or the track you clicked first and the rest at random. An album always plays in its order and leaves the setting as it is, so the next playlist plays shuffled again. Switching shuffle in the player (also during an album) changes the setting; the button in the player shows the mode of what plays now. Radio stays without shuffle. When you play on another device, its own setting counts.
- Curated mixes (e.g. "Old School Hip-Hop", "90s Rock") list only the tracks in your library, numbered 1, 2, 3, without greyed-out entries and without "x of y tracks in your library". Charts and classics (number-one hits, Grammy, Eurovision) still show what you are missing at its place. Which kind a list is says the list file (`"show_missing": false`); the CSV importer writes it for new mixes.
- Shorter heads on the playlists audium makes, with every piece of information once: "Never heard" says "New every Monday" on top and "From your library, never played yet." below the name, without the theme a second time and without "The next one comes on …". Genres, decades and "genre of the decade" lose descriptions that only repeated the name; styles say only which genre they belong to, mixes "Tracks that sound alike." The sentence on where the tracks come from ("From a published list …, matched against your library", "From the genre and year tags of your files", ...) is gone from the playlist pages, the cover badges and the legend on Discover. Tracks added by sound recognition are still counted, in the line with the length. Subsonic apps get the shorter descriptions too.

## [0.2.5] - 2026-12-06

### Updating from 0.2.4
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself). No database migration.

### Added
- Charts & classics: five new mixes for every mood, "Party", "Calm", "Good Feelings", "Indie" and "Dinner". Like the other lists they appear on Discover once the library has enough of their tracks.

### Fixed
- A track that cannot be played no longer leaves the player saying it plays: the play button shows play again, the track is not marked as playing in lists and the queue stays on it. Pressing play tries the track again.
- Phones, tablets and the Android app: a tap on the artist or the album in a track list plays the track, like a tap anywhere else on the row, instead of opening the artist or album. The row's menu (…) leads to them; with a mouse they stay links.

## [0.2.4] - 2026-12-05

### Updating from 0.2.3
- `docker compose pull && docker compose up -d` as usual (the image tag `0.2` gets it by itself).
- One database migration runs at the first start (saved auto-playlists). Playlists saved from an auto-playlist or mix before become saved mixes that follow it, but only when they were not changed since; all others stay your own playlists. audium copies the database to `data/backups/` first.
- After the update, audium makes the new covers of the auto-playlists and charts once in the background. Until then the old covers show.

### Changed
- Radio from the song that plays: "Play" on its station no longer starts the song over. It goes on where it is (or where it was paused), now as the first track of the station, and the station follows. The same for the radio of an album or artist whose first track is the song that plays. Any other track of the station starts from the beginning as before.
- Settings > Library folders is ready at once with a big library: the folders, the scan button and the scan status no longer wait for the counts of tracks, albums and artists. The server keeps the counts until the library changes (a scan, a folder switched on or off, missing tracks removed) instead of counting all tracks on every visit, and the page asks for them every 10 seconds instead of every 1.5 seconds during a scan.
- "Back" leaves out detours: opening a page that is already on the way back (playlist, artist, album, the same artist again) cuts the way back to it, so "back" from there leads to the playlist instead of through the album and the artist again. A way through different pages stays as it was. The arrow, the browser's and the phone's back button and the swipe all do the same, and the pages left out never show on the way.
- A track played from the search comes into the queue alone, without the other hits. With endless playback on, its radio follows right after it (preloaded, so there is no gap); tracks queued meanwhile come first. Without endless playback, playback ends after the track.
- Covers of the country charts (e.g. "No. 1 hits · 70s · Germany"): the real flag, small in the top right corner, instead of a drawn band across the bottom; the text sits in the middle of the gradient, on all chart covers. Every country of a list gets its flag, also ones added later. The flags come from flag-icons (MIT). All chart covers are made once more, in German and English.
- Every playlist audium makes has a cover of its own with its name in your language, no longer the album cover of its first track. A small line on top says what kind it is ("Mood", "Mix", "Sound mix", "Custom rule", "Genre", "Style", "Decade", "Genre & decade"), and each kind has its own look: a glow for moods, rings for mixes, waves for sound mixes, a frame for custom rules, stripes in their own colour for genres and styles (the colour of their albums, as before), the decade large over a dot grid. A cover only changes with the name or the design, not with the tracks. Genres and styles lose their blurred collage of album covers. The web player, the apps and Subsonic apps show the covers without doing anything.
- "Save as playlist" on an auto-playlist or mix no longer makes a copy: it saves the playlist audium makes, which then shows with your playlists (in the sidebar and on your profile, marked with a small spark) and changes along with it: name, cover and tracks. The button then says "Saved"; a click on it stops saving it. A saved playlist cannot be edited; to have its tracks in a playlist of your own, the new "…" menu next to it adds them to one. If audium hides, deletes or empties the playlist, it stays in your list as "no longer available" until you remove it. Playlists saved before are turned into such subscriptions when that is safe (unchanged, private, matching exactly one auto-playlist you can see); all others stay your own playlists. Subsonic apps show them as before, read-only.
- Every playlist says who it is by: "by you" for your own, "by Anna" for one shared with you, "by audium" for every playlist audium makes (auto-playlists, mixes, charts, saved mixes). On the playlist's page and in the line under its name on the start page, your profile, Discover and in the search, e.g. "by audium · 50 tracks"; the sidebar says it when you point at a playlist.

### Fixed
- Desktop app on Windows: the whole window could get a scrollbar of its own, right after the start too, and move the title bar, the window buttons and the player out of place. The window itself never scrolls now, only the page, lists and the queue do.
- Warnings in the settings (e.g. "folder not found") had too little contrast in the light theme.
- A short loss of the connection (a Wi-Fi change, a server restart) no longer turns the app black for a moment. Requests are retried quietly and wait for the server; only after 5 seconds without an answer does the notice "No connection to the server" show. The page stays as it was (scroll position, filters, open menus), loads what it missed once the server is back, and actions taken meanwhile (a favourite, a track added to a playlist, a play reported) are sent then. Pages opened during a longer gap show what they showed last time, also after restarting the app. A track whose stream broke off goes on at the same place instead of skipping to the next.
- The "playing" animation shows only in the list the music plays from, and there only on the entry that plays (a playlist may hold a track twice). Another list with the same track, e.g. its album while it plays from a playlist, only highlights the track's number; a click there plays it anew from that list instead of pausing it.

## [0.2.3] - 2026-12-03

### Added
- Lists can have a season, e.g. `"season": {"from": "11-25", "to": "12-26"}` for Christmas songs (also over New Year, e.g. `12-20` to `01-06`; see `backend/audium/data/lists/README.md`). Within it, Discover suggests the playlist at the top under "Right for now". Outside it, the playlist is not suggested on Discover but is still there and search finds it. Lists without a season stay as they were. The server's time zone (`TZ`) decides the day.
- Charts & classics: two new mixes, "Old School Hip-Hop" and "90s Rock". Like the other lists they appear on Discover once the library has enough of their tracks.
- Playlists from a list (number-one hits per country and decade, Grammys, Eurovision) get a cover of their own that says what is in them, e.g. "No. 1 hits · 70s · Germany" or "2000s · USA" over a band in the flag's colours. The server makes it in German and English and hands out the one in each user's language, so the web player, the apps and Subsonic apps show it without doing anything. The image now includes the DejaVu fonts (about 1 MB) for the text.
- Discover: "Noch nie gehört" ("Never heard"), every user's weekly playlist of 30 tracks from the library they have never played, around one theme: a genre, a sound mix (after the audio analysis) or artists like one they play a lot (while similar artists come from ListenBrainz), e.g. "Never heard: Jazz". Themes close to your taste come more often, and the same theme never twice in a row. A new one is there every Monday early in the morning (server time); during the week it stays the same, also while you play it. It is a card at the top of Discover and a page of its own. Nothing is stored for it; Subsonic apps do not show it yet.
- Discover: ways in by country, decade and genre. A country opens all its charts in order of time, a decade all playlists of it (its charts, the decade itself, its genres), a genre the genre with its decades. A playlist is in each that fits, e.g. a German chart of the 80s under Germany and under the 80s. The pages have addresses of their own (`/discover/decade/1980`), so they can be bookmarked and shared.

### Changed
- Discover stays short with a big library: each section shows at most 8 playlists (4 on a phone), the rest behind "Show all", also the charts. The filter field at the top is gone; the ways in and search take its place.
- Number-one playlists have a shorter name that fits on tiles and in the sidebar: "Nr.1 Hits Deutschland: 80er" / "No.1 Hits Germany: 1980s" instead of "Nummer-eins-Hits …", also on their covers. Existing ones are renamed with the next update of the auto-playlists, unless you renamed them yourself.

### Fixed
- Playlists from a list find a track also when the list writes it as "Song - Remix" and the library as "Song (Remix)" or plain "Song", as they already did for "- Remastered" or "- Live".
- Chart playlists take the original recording when the library has several versions of a hit: a live or unplugged take, a remix, a demo, a best-of or a remaster only when there is nothing better (a live take still beats a gap). A hit the list itself names as live keeps its live version. Existing chart playlists are corrected with the next update of the auto-playlists.
- Android app and installed web apps: the tab bar at the bottom no longer squeezes its icons against its top edge. It grows by the height of the gesture bar below it instead of losing that height.
- Phones: in Now Playing the title, seek bar and buttons sit at the bottom, within reach of the thumb, instead of in the middle with empty space below; the cover stays centred above them.
- Phones: the back arrow at the top no longer lets the page show through once you scroll. Until the bar turns solid with the page's title it gets the bar's nearly opaque background; at the very top it is still the bubble over the cover.
- Phones, tablets and the Android app: a tapped icon button (shuffle, repeat, ...) or list row no longer keeps a grey circle or background behind it until the next tap. Whether shuffle, repeat or the queue is on shows in the colour and in a small dot under the icon (also on the shuffle button of an album or playlist); a tap only flashes briefly. With a mouse the hover highlight stays.
- On a computer a click on the track title in the player bar no longer opens Now Playing; only its button does (or N). On phones a tap on the bar still opens it.
- The shuffle button of an album, playlist, artist or the favorites no longer starts them over while they play (or are paused): it only switches shuffle, like the one in Now Playing, and the current track plays on. It shows whether shuffle is on. On a list that is not playing it still starts it in random order.
- Playlists of the decade 1900-1909 are called "Die 1900er" / "The 1900s" (and "Jazz der 1900er") instead of "00er", which could also mean the 2000s.

## [0.2.2] - 2026-12-01

### Changed
- The web interface starts faster, above all on phones: other pages load when first needed (and in the background right after the start), so the start page needs about a third less JavaScript.

### Fixed
- Start page: the sections no longer jump down while they load. They appear from top to bottom, each once the ones above it are complete, and the covers at the top load first.
- Demo mode: visitors can log out again. Settings > Account was hidden in the demo, and the logout button is on that page. It now shows there with only the logout.

### Security
- Turning off "audium apps and API tokens" now also stops API tokens used as an OpenSubsonic `apiKey` and the media tokens of the apps (stream and cover links). Before, both kept working until they expired or were revoked.
- The Subsonic API refuses form bodies larger than 1 MB. They are read before the login is checked, so before this anyone who could reach the server could make it hold very large requests in memory.

## [0.2.1] - 2026-12-01

### Added
- Context menu on a right-click for albums, artists and playlists too (play, play next, add to the queue or a playlist, radio, favorite album), and for tracks in the queue ("Remove from queue").
- Desktop app: a right-click no longer shows the browser's menu ("Back", "Reload", ...). Text fields and selected text keep the system menu for copy and paste.
- Endless playback (Settings > Playback, off by default): when the queue runs out, a radio plays on: from the album that played, otherwise from the last track. It is queued while the last track still plays, so it follows without a gap.

### Changed
- Settings on wide screens: the menu and the settings page scroll separately, so a long page no longer moves the menu out of view.
- Desktop app 0.2.1 (after 0.1.3): the app now has the same version as the server and is released with it, so Settings > About shows at a glance whether the app or the server is behind. It brings what the web UI gained since app 0.1.3: Charts & classics, the context menu, endless playback, the list of devices and the rest of 0.2.0 and 0.2.1. Installed apps update themselves to it.

### Fixed
- A right-click on a track opens the menu where the mouse is, not at the row's … button. Near the screen's edges it opens to the left or upwards.
- The menu works with the keyboard: arrow keys, Home and End move through it, Escape and Tab close it, and the focus goes back to where it came from.

### Security
- Demo mode: visitors no longer see each other's sessions (IP address and browser) under Settings.
- Demo mode: wrong passwords no longer lock the shared account for everyone; the limit per IP address stays.
- Demo mode: the shared app password no longer records which app used it last, so visitors cannot leave text there for others.

## [0.2.0] - 2026-11-30

### Updating from 0.1
- In `docker-compose.yml`, change the image tag from `0.1` to `0.2`, then `docker compose pull && docker compose up -d`. Nothing else needs changing.
- Two database migrations run at the first start (devices, removed tracks of auto-playlists). audium copies the database to `data/backups/` first.

### Added
- Discover > Charts & classics: playlists from published lists (number one hits by country and decade, ...), matched against your library. Entries you don't have stay in the list, greyed out at their place.
- Auto-playlists: the admin can take a track out that doesn't fit (×). It stays out when the playlist is made again, and so do the few tracks that sound most like it; "Removed tracks" lets them back in.
- Search finds playlists too: your own, shared ones and the Discover playlists.
- Settings > Devices lists all your browsers and apps: online ones with what they play and a button to control them, offline ones with when they were last online. Offline devices can be removed; devices not online for 90 days disappear by themselves. Each user sees only their own devices.
- Demo mode (`AUDIUM_DEMO=true`, off by default): a read-only public instance with one shared account; see [docs/demo.md](docs/demo.md).
- Desktop app: after it updated itself, a notice says to which version, with a link to what's new.

### Fixed
- Accessibility: track rows no longer nest buttons inside a button (screen readers announce the number and "play"/"pause"), better contrast of faint text in both themes, larger hit areas for artist links, keyboard focus on the play button on phones.
- Desktop app 0.1.3: the Mac app is there again (app 0.1.2 went out without it, GitHub had no free Mac to build it), and the apps on all three systems update themselves to it. The app builds no longer wait for each other: one system that fails to build no longer holds back the updates of the others.

## [0.1.3] - 2026-11-26

### Added
- Playlists: tracks picked automatically (by a smart playlist, "fill automatically" or a saved auto-playlist) are marked with a small spark, "Added automatically".
- Playlists filled automatically can be edited: change the filters and fill the playlist anew with the new selection.
- When the server cannot be reached, a notice says so instead of the page looking broken; audium keeps trying and loads what was missed once the server is back. The desktop app started without network opens with the last session instead of an empty window.
- Settings > Shortcuts: "Seek with ← / →".
- Desktop app for macOS (one app for Apple silicon and Intel) and Linux (AppImage, .deb package), with the same features as on Windows: the top bar as the title bar, "now playing" in full screen, swipe back and forward, updates by itself. On macOS and in the AppImage a new version is put in place in the background and is there at the next start; the .deb package is updated by hand.
- Settings > Connect apps: the download section is now "audium for Windows, macOS and Linux", with a hint for the system you use.

### Changed
- The plain ← / → keys no longer seek 10 seconds unless turned on under Settings > Shortcuts; they are left to the page (lists, sliders). Shift+← / → still skip tracks.

### Fixed
- Artist pictures: an `artist.jpg` in an artist's folder no longer goes to another artist who has an album in that folder (a collaboration, an odd album artist tag, Various Artists).
- Artist page: "Appears on" loads faster in large libraries.
- Linux app: the window belongs to the audium launcher in the dock and task bar (the program is now called `audium`), and the scroll bar no longer covers the last row.

## [0.1.2] - 2026-11-23

### Added
- Settings > About: the version of the server (and of the desktop app), links to the source code, the changelog and the bug reports, and the licenses.
- Desktop app for Windows (`app/`, Tauri): the web interface as a program of its own that connects to your audium server. It has its own versions and releases (`app-v*` tags); see [app/README.md](app/README.md).
- Settings > Connect apps: a section "audium for Windows" with the download link and the server address to enter.
- Desktop app: its own title bar with the search field and the window buttons, like in a browser.
- Desktop app: updates itself. New versions are downloaded in the background and installed when you close the app (or at the next start, if Windows was shut down with the app open). It never closes by itself while you listen; "Update ready" in the top bar offers "Restart now". Apps installed before this version need the new version installed by hand once.
- Desktop app: "Now playing" fills the whole screen; closing it leaves full screen again.
- Desktop app: swipe back and forward, from the window edge on a touch screen or with two fingers on a touchpad.
- Desktop app: links to other sites open in the browser.

### Changed
- Home: "Radios for you" shows only the stations, without the reason below ("Played a lot").
- Settings: the list shows only the names of the pages, without the short description below each.
- The buttons for new smart playlists (home page, sidebar) are gone; existing smart playlists keep working.

### Fixed
- Desktop app: after hours in the background the window could stay black until the app was restarted (WebView2 had ended or lost the page). The app now reloads the page, or restarts itself, and notes it in `%LOCALAPPDATA%\io.github.mushroommedia.audium\logs\webview.log`.

## [0.1.1] - 2026-11-22

### Fixed
- A first start that was stopped while the database was being created (container stopped, NAS restarted) left a half-created database, and audium no longer started (`table ... already exists`). Database upgrades are now all-or-nothing, and such a half-created database without accounts is set aside (`audium.db.unfinished-<time>`) and created again.

### Added
- `AGENTS.md`: installation and setup guide for AI assistants. Paste the repository link into your assistant and it knows how audium is installed.
- `SECURITY.md` (how to report vulnerabilities) and `CONTRIBUTING.md`.
- README: automatic nightly updates with a cron job.

### Changed
- Phones show the volume slider in the now-playing view while they control another device.

## [0.1.0] - 2026-11-22

First public release.

### Library
- One container for large collections (100,000+ tracks), several read-only music folders below `/music`.
- Incremental scanner: unchanged files cost one `stat()`, moved files keep their identity, network shares that are not mounted are marked offline instead of deleted. Scans run in the background, can be cancelled and resumed.
- All common formats (MP3, FLAC, Ogg, Opus, AAC/ALAC, WMA, WAV, AIFF, APE, WavPack, Musepack, DSD, ...); missing tags are filled from the folder structure.
- Covers and artist images, cached as WebP; full-text prefix search that ignores punctuation (`nwa` finds N.W.A., `ac dc` finds AC/DC).

### Listening
- Web player with queue, shuffle, repeat, gapless-style preloading, keyboard shortcuts and Media Session (lock screen, media keys); installable as a PWA.
- Streaming of original files with seeking; on-the-fly transcoding with ffmpeg for formats the browser cannot play, and a lower quality per user for slow connections.
- Remote control between your devices; several browser tabs act as one player.
- Radio from a track, an album or an artist, with feedback.

### Playlists and discovery
- Playlists, favorites, listening history; sharing with individual users as viewer or editor, or with everyone; live updates.
- Smart playlists with a rule editor (several genres per condition, "in the direction of" an artist).
- Auto-playlists without the cloud: normalized genres and styles, decades, activities and moods, and mixes from audio analysis (Essentia: tempo, key, energy, danceability), each track with a short reason. Generated playlists get covers of their own.
- Discover page, similar artists, "Appears on" on artist pages.
- Audio analysis on x86_64; the style models (CC BY-NC-SA 4.0) are downloaded on first use, not shipped.

### Apps
- (Open)Subsonic API under `/rest` for apps like Symfonium, Amperfy or Feishin, with a revocable app password per app.

### Accounts and administration
- Setup wizard in the browser on first start: admin account, music check, permissions.
- Invites, argon2id passwords, login rate limiting, API tokens; own username, display name, avatar color and password.
- Admin area: library folders with folder picker and exclusions, accounts, background jobs.
- English and German, per user.
- Database migrations run on start, with a backup copy of the database first.

[Unreleased]: https://github.com/mushroom-media/audium/compare/v0.2.9...HEAD
[0.2.9]: https://github.com/mushroom-media/audium/compare/v0.2.8...v0.2.9
[0.2.8]: https://github.com/mushroom-media/audium/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/mushroom-media/audium/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/mushroom-media/audium/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/mushroom-media/audium/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/mushroom-media/audium/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/mushroom-media/audium/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/mushroom-media/audium/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/mushroom-media/audium/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/mushroom-media/audium/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/mushroom-media/audium/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/mushroom-media/audium/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/mushroom-media/audium/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/mushroom-media/audium/releases/tag/v0.1.0
