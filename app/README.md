# audium app (desktop and Android)

The audium web interface as a desktop app, built with [Tauri 2](https://tauri.app). It connects to an
audium server you enter on the first start, logs in with a bearer token and plays from there. The
app has no music, database or audio analysis of its own: everything comes from the server.

Status: Windows, macOS (Apple silicon and Intel, one universal app) and Linux (AppImage, .deb).
Windows is tested in daily use; macOS and Linux are new. Android builds (see below), with no
release yet.

License: MIT (like `frontend/`), see [LICENSE](LICENSE).

## How it fits together

- `frontend/` is the same code as the web UI. `npm run build:app` builds it with `--mode app`
  (`frontend/.env.app` sets `VITE_AUDIUM_APP=1`) into `frontend/dist-app/`. In that mode the login
  screen also asks for the server address, requests use a bearer token instead of the cookie, and
  stream, cover and event URLs carry a media token (`frontend/src/lib/api.ts`).
- `app/src-tauri/` is the Tauri shell around it: window, icons, installer, updates. The window has
  no system title bar; the page's top bar takes its place, with the search field
  (`frontend/src/lib/components/WindowFrame.svelte`, window permissions in
  `capabilities/default.json`). On Windows and Linux the frontend draws the window buttons
  (`tauri.windows.conf.json`, `tauri.linux.conf.json`); on macOS the page reaches up under a
  transparent title bar that keeps the system's buttons at the top left (`tauri.macos.conf.json`).
  On Windows a page lost by WebView2 is reloaded (`src/recover.rs`). Otherwise the frontend calls
  no Rust code but the updates (`src/update.rs`); it only talks HTTP to the server.
- On Linux the program is called `audium` (`mainBinaryName` in `tauri.linux.conf.json`), not
  `audium-app` as the Cargo package: the desktop matches a window to its launcher
  (`audium.desktop`) by the program name, and otherwise shows the bare `audium-app`.
- On Linux the window is WebKitGTK, which plays audio through GStreamer. The AppImage brings the
  GStreamer plugins along (`bundleMediaFramework`); the .deb package depends on the system's
  `gstreamer1.0-plugins-base` and `-good`. Formats GStreamer cannot play (AAC, for example) the
  player requests converted from the server.
- The server allows the app's origin (`http://tauri.localhost` on Windows, `tauri://localhost` on
  macOS/Linux) through `AUDIUM_APP_ORIGINS`, which contains both by default. Admins can switch apps
  off under Settings > Interfaces.

## Building on Windows

You need, once:

1. **Node.js** 20 or newer (`winget install OpenJS.NodeJS.LTS`).
2. **Microsoft C++ Build Tools** with the workload "Desktop development with C++":
   `winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"`
3. **Rust**: `winget install Rustlang.Rustup`, then open a new terminal.
4. **WebView2**: already part of Windows 10/11.

Then, in this folder:

```powershell
npm install
npm run build
```

The first build takes a few minutes. The installer ends up in
`src-tauri\target\release\bundle\nsis\audium_<version>_x64-setup.exe`; the bare program is
`src-tauri\target\release\audium-app.exe`. The installer is not signed yet, so Windows shows a
SmartScreen warning ("More info" > "Run anyway").

## Building on macOS and Linux

The same `npm install` and `npm run build` in this folder, after installing Node.js and Rust
(`rustup`). On macOS also the Xcode command line tools (`xcode-select --install`); the app is in
`src-tauri/target/release/bundle/macos/`, the disk image in `bundle/dmg/`. On Linux (Debian,
Ubuntu) first:

```bash
sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf \
  build-essential curl file gstreamer1.0-plugins-base gstreamer1.0-plugins-good
```

The AppImage and the .deb package end up in `src-tauri/target/release/bundle/appimage/` and
`bundle/deb/`. Without a Mac or a Linux machine: the workflow `.github/workflows/app.yml` builds
all three on every pull request that changes `app/`; the packages are on the run's page.

The Mac app is signed only ad hoc (no Apple Developer account), so macOS blocks its first start
once: System Settings > Privacy & Security > "Open Anyway".

For development, `npm run dev` starts the frontend in app mode (Vite, port 5173) and opens it in
the app window with hot reload. A local server to connect to: `docker compose -f
docker-compose.dev.yml up app` in the repository root, then `http://localhost:8080` in the app.

## Android

The same frontend in the Android WebView, with one native part: the music plays in a playback
service (`plugin/`, a Tauri plugin in Kotlin with Media3), not in the WebView. Android freezes or
ends a WebView that sits in the background, and with it the player; the service keeps the
notification, answers headphones, Bluetooth and the lock screen, and plays the queue on by
itself. When Android has ended the app during a pause, play on the headphones starts the
service again (`MediaButtonReceiver`) and it resumes the queue it saved
(`onPlaybackResumption`). The frontend hands it the current track and the next ten and
follows when it moves on (`frontend/src/lib/native.ts`, `nativeQueue.ts`). The service gets
the server address and the bearer token for its own requests and keeps the token encrypted with
a key in the Android Keystore, so streams resumed hours later do not depend on the short-lived
media token in their URLs.

Widgets for the home screen (`plugin/android/.../Widgets.kt`, layouts in `res/`) are native
too, since the WebView cannot draw them:
- **Player:** its buttons send media buttons, as headphones would.
- **Playlist:** a tap fetches the playlist's tracks with the stored token and hands them to the service. `PlaylistPicker` chooses the playlist when the widget is placed, a screen in audium's colours: saved playlists first, then audium's other auto-playlists and mixes (`Library.rows`). A playlist with a built-in cover design (`cover_preset`) shows it in the picker and the widget: the app draws the 25 designs in its WebView with the pages' own SVG (`frontend/src/lib/presetCovers.ts`) and hands them to the plugin once after an install and whenever a design changed; `PresetCovers` keeps them in the app's files, so they need no server.
- **Album of the day:** taken from `/albums` at a place given by the date; only albums with a cover count.
- **Source:** a playlist or album widget has the source it was placed with, the server or the device (`MusicSource`). `PlaylistPicker` is the configuration screen of both: only when the device and a server are both set up it asks first ("Dieses Gerät" / "Server"; the album widget has nothing else to choose), with one source it goes straight on (the album widget does not even show a screen), and with neither the server's way shows what to do. A widget placed before there were two sources has the server, or the device when that is all there is. When the app is logged out of the server, the widgets of the device keep what they have (`Library.forgottenAtLogout`).
- **Widgets of the device** (`LocalLibrary.kt`) read the extract `widgets.json` that the app writes beside its library (`src-tauri/src/local/widgets.rs`: whether a music folder is set up, the playlists with the files of their first 1000 tracks and their cover or design, the albums with a cover, the folder of the covers) and never the database; they work while the app is not running and make no network connection. Rust rewrites it (beside, then moved in) at the start, after a scan, after a playlist or cover request changed something and after a folder was removed; the frontend then tells the plugin (`local_changed`) to draw the widgets again. A tap plays the files by `file://` path in the playback service, as the app does; tracks whose file is not there (a memory card taken out) are left out, and with none left the widget says so. The album of the day is the same place by date as the server's, among the albums with a cover, and stays the same all day. An album widget opens the app at `/albums/<id>?source=device|server`: the ids belong to one library, so the app switches to that source first (`widgetOpen.ts`).

Which layout a widget shows at which size is `WidgetSizes` (playlist and album: one cell only the cover).

A widget that opens the app passes the page in the launch intent, and the frontend goes there
(`followWidgets` in `native.ts`). Widget texts are Android string resources (`values`,
`values-de`), so they follow the phone's language, not the language set in audium.

Swiping the notification away while paused ends the service on purpose: play on the headphones
then starts it again with the saved queue. Crossfade is not available on Android. The equalizer
(Settings > Playback) is part of the service too, an audio processor in ExoPlayer (`Equalizer.kt`),
so it keeps playing in the background; the frontend hands over its settings (`set_equalizer`) and
the service keeps them for a start without the app.

Building (Android Studio with its SDK and NDK, and the Rust targets
`rustup target add aarch64-linux-android x86_64-linux-android`); `app/src-tauri/gen/android`
is generated and not in the repository:

```powershell
$env:JAVA_HOME = "C:Program FilesAndroidAndroid Studiojbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATAAndroidSdk"
$env:NDK_HOME = "$env:ANDROID_HOME
dk<version>"
npx tauri android init
node ../scripts/android-icons.mjs apply src-tauri/gen/android
npx tauri android build --debug --apk
```

The second step replaces the icon of Tauri's template by audium's (`src-tauri/icons/android`:
an adaptive icon with background and foreground apart, a round one and pictures for phones before
Android 8; made by `frontend/scripts/make_icons.py`). The notification's small icon is in the plugin
(`plugin/android/src/main/res/drawable/audium_notification.xml`). CI checks the built APK with
`node scripts/android-icons.mjs check <apk>`: it fails if audium's icons are missing or Tauri's
are in it.

The unit tests of the service: `gradlew :tauri-plugin-audium:testDebugUnitTest` in
`src-tauri/gen/android`. The workflow `.github/workflows/app.yml` builds a debug APK on every
pull request that changes `app/`, and a release APK: unsigned there, signed with audium's key for
an `app-v*` tag (`scripts/android-signing.mjs`, key and secrets in docs/development.md, Android
release key). To build a signed one locally, run `node ../scripts/android-signing.mjs apply
src-tauri/gen/android` after the init, set `AUDIUM_KEYSTORE_FILE`, `AUDIUM_KEYSTORE_PASSWORD`,
`AUDIUM_KEY_ALIAS` and `AUDIUM_KEY_PASSWORD`, and run `npx tauri android build --apk --target aarch64`.

## Local music (in progress)

The apps are to play music on the device itself, without a server (ticket "lokale Musik").
`src-tauri/src/local/` holds the library:
- **Database** (`db.rs`): SQLite in the app's data folder. Its migrations only append.
- **Scan** (`scan.rs`): reads tags (`lofty`), length and covers (embedded, or `cover.jpg`/`folder.jpg` in the folder). It reads only new or changed files and drops the ones that are gone. It never writes into the music folders.
- **Covers** (`cover.rs`): made small once, in 64, 256 and 600 px.
- **Covers by hand** (`usercover.rs`): an album's own picture (`albums.custom_cover`, migration 6; it wins over the scanned one and no scan touches it) and a playlist's picture or built-in design (`playlists.cover`, `cover_preset`), in the shapes of the server's cover endpoints (`POST/DELETE /albums/{id}/cover`, `POST/PUT /playlists/{id}/cover`). The page sends a chosen picture as base64 in the request's JSON (`localSource.ts`); it is made small like the scanned covers, at most 10 MB and 50 megapixels, and nothing is written to the music folders. There is no online search on the device: that source makes no connection to the internet.
- **Tests:** `cargo test` in `src-tauri`, on generated WAV files.

The frontend reaches it through `frontend/src/lib/source.svelte.ts` and `localSource.ts`:
- **Requests:** `api.ts` passes them to the command `local_request`. `local/api.rs` answers the library's paths (`/albums`, `/artists`, `/tracks`, `/search`, ...) in the REST API's JSON shapes, so the pages stay the same.
- **Streams and covers:** they come from the files through Tauri's asset protocol. Its scope holds only the chosen folders and the cover folder. On Android the playback service reads `file://` paths itself, with the permission `READ_MEDIA_AUDIO`.
- **Welcome assistant:** the very first start of an app opens a short assistant (`frontend/src/routes/Welcome.svelte`, logic in `lib/welcome.ts` and `lib/welcome.svelte.ts`) with at most three screens: what audium is, then the choice "Only on this device" or "Connect to my server", then the folder or the server address and sign-in. It uses the same functions as the sign-in page (`lib/deviceStart.ts`, `login`). Skipping leads to the sign-in page; that it was seen is kept on the device (`audium.welcomeSeen`), so it never comes by itself again, and an app that was set up before is counted as having seen it. Settings > About opens it again. The web build leaves it out.
- **Folders on Android:** the system's own folder dialog (`ACTION_OPEN_DOCUMENT_TREE`, `plugin/.../FolderPath.kt`). The scan and the player read files by path, so only what has a path is taken: the internal storage (`/storage/emulated/0/…`) and memory cards (`/storage/<id>/…`); anything else (a cloud drive, the Downloads provider, a USB drive) is refused with a hint, `content://` is not used. The library reads by path with `READ_MEDIA_AUDIO` alone; `READ_MEDIA_IMAGES` only matters for `cover.jpg`/`folder.jpg` in a folder, and Settings > Music on this device says what is missing when it is refused. The settings list each folder, and one that is not there (`reachable: false`, a card taken out) keeps its tracks and says so. A folder inside or around another one, or around the downloads' folder (`<data>/downloads`), is refused (`overlaps:`, `downloads:`).
- **Start without a server:** the start page offers "Music on this device" (folder dialog on the desktop, the system's folder dialog on Android). The choice is kept as `audium.mode = local`, and the session runs without a server and without a login.
- **Hidden features:** the source's capabilities (`can()`) hide what needs a server.

Still to come: local playlists and favorites, connecting a server later.

### Device and server in one library (ticket "gemeinsame Bibliothek")

With music on the device and a server, the app shows both as one library (`frontend/src/lib/mixedSource.ts`, switched on by `mixedLibrary.svelte.ts` from `findSources()`; off under Settings > Music on this device, and never in the web build). It is the server's source `kind` with both libraries behind it:

- **Ids:** the device's ids are shifted by `DEVICE_BASE` (2^40) in `trackRef.ts`, so ids stay plain numbers that are unique over both, and every path that takes an id (`/albums/{id}`, `/tracks/by-ids`, `/history`) knows which library to ask. `sourceRef` writes one as `server:123` / `device:45`.
- **Order and paging:** lists (tracks, albums, artists, A-Z, search) are merged in the server's order (`mixedOrder.ts`: the server's sort keys, articles ignored; on a tie the server comes first). The device's list is read once (pages of 500) and sorted in memory; for a page the server is asked for a window by proportion, then corrected by ranks (at most a few requests). `mixedGate.test.ts` counts them for 100,000 + 50,000 tracks.
- **Duplicates:** an album of the device is the server's if `nameKey(artist)|sortKey(title)` are the same (`mixedDuplicates.ts`); its tracks are then hidden (the server's play), and an artist both have is one. Single tracks are not compared, because the device's tags would have to go to the server. "Nur dieses Gerät" shows everything of the device, twins included, and does not ask the server.
- **Playlists:** playlists of the device stay on the device and are listed next to the server's; only tracks of the device fit into them. A track of the device in a playlist of the server becomes a placeholder: `POST .../items` with `local_refs` (`<device key>.<local id>`, the key is random and kept in `localStorage`). The server stores position and code only, and gives it back only to the user who added it and only with `placeholders=true`. The app resolves its own device's codes through the local library and hides the others; the playlist counts the ones it resolves. A playlist export or import (not built yet) must leave placeholders out.
- **Favorites and plays** of device tracks stay on the device; the lists show both.
- **Not done:** merging "Zuletzt gehört" and the statistics of both, single-track duplicates, an A-Z index that is exact (it probes by letter), and playing "all" in the merged order (server tracks first, then the device's). Not tried on a real device yet.

## Automatic downloads

Per device, off by default (Settings > Downloads, `frontend/src/lib/autoDownloads.ts`): a space of 1, 2, 5 or 10 GB that the app fills by itself, so there is music offline without having thought of it.
- **The server chooses** (`POST /discover/auto-downloads`, about 70 % familiar, 30 % to discover, charts/new/random where there is little taste yet). The app sends the space it has left and every track id it has downloaded (`exclude`), so nothing is loaded twice; it loads only what comes back.
- **One set of its own:** the downloads are the set `autodl:tracks` next to the own sets (album, playlist, track, favorites, mix), in the same tables, so the worker, Wi-Fi only, the offline library and the reporting of plays offline work as for any download. A track an own set holds as well stays when the automatic set lets it go, leaves the automatic set and does not count against its space (`auto_bytes` in `download_state`).
- **Weekly exchange:** when the app runs and the last exchange is seven days old (checked at the start, when the server is back and every hour), tracks that were played are replaced first, but only as far as the server has others to put in their place (a small library does not shrink the set; `auto_heard`, migration 7, filled when the player reports a play, offline too), failed ones are dropped, and the freed space is filled with a new suggestion. Changes of the settings and "Empty" run one after the other with the sync. Changing the space, or switching on, does this at once without dropping what was played; a smaller space cuts the end of the set. If the server cannot be asked nothing changes and the next check tries again.
- **Only while the app runs** (decided in the ticket): there is no background service for a closed app. Charging state is not looked at; loading follows the settings for new downloads (Wi-Fi only on a phone) and takes one file at a time, as always.
- **Empty** removes the set; it fills again with the next weekly exchange or when switched off and on. The web player has none of this.

## Updates

The installed app updates itself from the GitHub releases: it downloads a new version in the
background. Windows installs it when you close the app; macOS and the Linux AppImage put it in
place right away, for the next start. An app that is never closed restarts into a downloaded
update once it has not been used for about half an hour (frontend/src/lib/idleRestart.ts) and
comes back as it was (on Windows minimized or behind other windows included). The .deb package and a Mac app outside a folder of the user's
(still on the disk image, say) do not update themselves; Settings > About links to the downloads. How it works and how to release:
[docs/development.md](../docs/development.md#app-updates).
