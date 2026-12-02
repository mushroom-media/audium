# audium app (desktop and Android)

The audium web interface as a desktop app, built with [Tauri 2](https://tauri.app). It connects to an
audium server you enter on the first start, logs in with a bearer token and plays from there. The
app has no music, database or audio analysis of its own: everything comes from the server.

Status: Windows, macOS (Apple silicon and Intel, one universal app), Linux (AppImage, .deb) and
Android 8 or newer (APK for arm64). Windows is tested in daily use; macOS, Linux and Android are new.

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

The same Tauri app, built for Android: `src-tauri/gen/android/` is the Android project (Gradle,
Kotlin), created by `tauri android init` and changed by hand where noted. What only Android needs:

- **Home network:** plain `http://` is allowed (`usesCleartextTraffic` in `app/build.gradle.kts`),
  because most servers are reached as `http://192.168.x.x:8091`. Android 17 also asks for the
  permission "devices on the local network" at the first start (`LocalNetwork.kt`); without it the
  login times out.
- **Playing in the background:** the music plays in the WebView, as in a browser. `Playback.kt`
  adds what Android needs around it: a foreground service of the type "media playback" (without it
  Android stops the app shortly after the screen goes off), a MediaSession for the lock screen,
  headsets and Bluetooth, and the notification with its buttons. It pauses when headphones are
  unplugged. The page talks to it through `window.audiumAndroid`
  (`frontend/src/lib/nativeMedia.ts`), which stands in for `navigator.mediaSession`.
- **Screen:** the app draws edge to edge; the page keeps clear of the status bar with
  `env(safe-area-inset-*)`, and `MainActivity.kt` makes the page shorter while the keyboard is open.
- **Updates:** Android apps from outside the Play Store do not update themselves. A new APK is
  installed over the old one; that only works when both are signed with the same key.

### Building for Android

You need, once, besides Node.js and Rust:

1. **Android Studio**, and in its SDK Manager: an Android SDK platform, the "Android SDK Command-line
   Tools" and the **NDK (Side by side)**, version 30.0.16248370 like the CI (tick "Show Package Details").
2. Environment variables (Windows: System > Advanced > Environment variables, then a new terminal):
   `JAVA_HOME` = `C:\Program Files\Android\Android Studio\jbr`, `ANDROID_HOME` =
   `%LOCALAPPDATA%\Android\Sdk`, `NDK_HOME` = `%ANDROID_HOME%\ndk\<version>`.
3. The Rust targets: `rustup target add aarch64-linux-android x86_64-linux-android`.
4. On Windows, **developer mode** (Settings > System > For developers): the build links the Rust
   library into the Android project, which needs it.

Then, in this folder:

```powershell
npx tauri android build --apk --target aarch64
```

The APK ends up in `src-tauri/gen/android/app/build/outputs/apk/`. Without a release key it is
unsigned and a phone refuses it; for trying it out use `npx tauri android dev` (an emulator from
Android Studio's Device Manager, or a phone with USB debugging) instead. In the emulator, the
development server on your computer is `http://10.0.2.2:8080`.

The Kotlin unit tests (`src-tauri/gen/android/app/src/test/`), after a first build:

```powershell
cd src-tauri/gen/android; ./gradlew :app:testUniversalDebugUnitTest -x rustBuildUniversalDebug
```

The workflow `.github/workflows/app.yml` builds the APK on every pull request that changes `app/`
(unsigned, on the run's page) and, for an app tag, a signed one for the release.

## Updates

The installed desktop app updates itself from the GitHub releases: it downloads a new version in the
background. Windows installs it when you close the app; macOS and the Linux AppImage put it in
place right away, for the next start. The .deb package and a Mac app outside a folder of the user's
(still on the disk image, say) do not update themselves; Settings > About links to the downloads. How it works and how to release:
[docs/development.md](../docs/development.md#app-updates).
