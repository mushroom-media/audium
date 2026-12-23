# Development

Everything runs in Docker; no local Python is needed.

```bash
docker compose -f docker-compose.dev.yml build dev
docker compose -f docker-compose.dev.yml run --rm dev pytest          # tests
docker compose -f docker-compose.dev.yml run --rm dev ruff check .    # lint
docker compose -f docker-compose.dev.yml run --rm dev ruff format .   # format
docker compose -f docker-compose.dev.yml up app                       # run audium on :8080
```

The `dev` image contains the dependencies; the source in `backend/` is mounted, so code changes need no rebuild. The `app` service creates the admin `admin` / `admin-dev-password` (development only).

## Checking everything

One command runs what CI checks, so nothing has to be tried by hand before a pull request:

```bash
node scripts/check.mjs                    # everything: backend, frontend, quality gate
node scripts/check.mjs backend frontend   # only these stages
```

It needs Docker (running) and Node 24, the same in Git Bash, PowerShell and on Linux. CI's jobs call the same script (`scripts/check.mjs`), one stage each:

| Stage | What runs | Time: CI / Windows PC with Docker Desktop |
|---|---|---|
| `backend` | builds the `dev` image; `ruff check`, `ruff format --check`, `pytest` with coverage, [diff coverage](#diff-coverage) | 9 min / 14 min |
| `frontend` | `npm ci`, `npm run lint`, `npm run format:check`, `npm run check`, the script tests and the version check, `npm test` with coverage, `npm run build`, [diff coverage](#diff-coverage) | under 1 min / under 1 min |
| `quality` | the [quality gate](quality.md): a fresh synthetic library, the API checks, the build of web UI, app (`dist-app`, for the welcome assistant's checks) and website, audium, all Playwright checks, `node e2e/gate.mjs` | 14 min / 21 min |

A full run takes about 35 minutes on such a PC (8 cores), longer the first time (image, browser). On Linux, Playwright's browser may need system packages once: `cd frontend && sudo npx playwright install-deps chromium`.

It does not collide with anything running: each run has its own containers, volume and image tag, and audium listens on a free port of `127.0.0.1`. They are removed at the end, also after a failure or Ctrl+C (Docker's build cache stays, so the next image build is quick). Left in the checkout is only what a build leaves anyway (`node_modules`, `dist`, `dist-app`, `e2e/.results`). If the process was killed, look with `docker ps -a --filter label=audium.check` and `docker volume ls --filter label=audium.check`.

**Flaky browser tests:** after writing or changing a browser test, run it several times. Retries stay off, so one failed run fails the command:

```bash
node scripts/check.mjs quality --repeat 10                        # tests new or changed since origin/main
node scripts/check.mjs quality --repeat 10 -- ui.e2e.ts -g phone  # these tests (Playwright's arguments)
```

The repeated run comes after the gate. "Changed" is Playwright's `--only-changed`: a test file or something it imports differs from where the branch left `origin/main` (`--base <ref>` for another); a change to the app alone selects nothing, name the tests then.

Not part of it: the image build for amd64 and arm64 (CI only), and the tests of the desktop and Android apps ([below](#tests-in-the-android-app)).

## Diff coverage

Of the lines a branch changes, the tests must run at least 80 %. The stages `backend` and `frontend` check it, each for its own side, so CI's two required jobs go red below that, and `node scripts/check.mjs backend frontend` says the same beforehand. It lists every changed file with the lines no test ran. The logic is in `scripts/coverage.mjs`.

- **Changed** is what differs between the working tree and the merge base with `origin/main` (`--base <ref>` for another; the CI of a pull request takes its base branch), uncommitted and untracked files included. Fetch first: an old `origin/main` counts lines that are merged already. CI needs the whole history for this (`fetch-depth: 0`); without a merge base the check fails.
- **On `main` and on tags** nothing differs from `origin/main`, so the check passes: the lines were judged in their pull request.
- **Reformatting is no change.** A changed file of the frontend is compared with its old version as Prettier writes it with the project's settings (`frontend/.prettierrc.json`), so lines that differ only in their formatting do not count; every other difference does. A new file counts whole, and so does an old version Prettier cannot read.
- **Counted** are only lines the coverage tool sees as code: not comments, blank lines, CSS or the further lines of a statement that starts on an unchanged line. No such line changed: nothing to cover.
- **Measured:** `backend/audium/**/*.py` (coverage.py, settings in `backend/pyproject.toml`), `frontend/src/**/*.{ts,js,svelte}` and `frontend/public/sw.js` (Vitest with V8 coverage, `frontend/vite.config.ts`). Files no test imports count as not run.
- **Left out of the measured folders:** tests (`*.test.ts`) and type declarations (`*.d.ts`), nothing else.
- **Not measured at all:** the desktop app's Rust and the Android app's Kotlin (`app/`), the website (`website/`), the scripts (`scripts/`, `frontend/scripts/`), CSS and HTML, configuration files, and test code (`backend/tests`, `backend/perf`, `frontend/e2e`).
- **Only unit tests count.** The Playwright tests of the quality gate and of the Android app do not. So a changed line in a `.svelte` file needs a Vitest test that runs it. Logic is easiest to test in a `.ts` file next to it; what stays in the component can be rendered without further packages, which runs its script and markup, though not its event handlers and effects:

  ```ts
  import { render } from "svelte/server";
  import Heart from "./components/Heart.svelte";

  expect(render(Heart, { props: { id: 1 } }).body).toContain("<button");
  ```

A test that reads a source file as text (`import app from "../App.svelte?raw"`) does not count as running it; `vite.config.ts` sees to that.

## Layout

```
backend/audium/
  api/         HTTP routers (FastAPI). No business logic; they call services.
  services/    business logic and permission checks (users, auth, roots, library)
  db/          schema (SQLAlchemy Core), engine, migrations, pagination, search (FTS5), dialect helpers
  scanner/     walking, tag reading (mutagen), covers, incremental scan, scan jobs
  jobs/        DB job queue and worker loop
  devtools/    test library generator, load test, audio fixtures
  supervisor.py  runs API + workers in one container
frontend/      Svelte web UI; `npm run build:app` builds the same code for the apps (`--mode app`)
app/           desktop app (Tauri 2) around the frontend, connects to an audium server: see app/README.md
```

## Database migrations

Schema lives in `audium/db/schema.py`. After changing it, generate a migration in the container and review it:

```bash
docker compose -f docker-compose.dev.yml run --rm dev python -c "
from alembic import command; from audium.db.migrate import alembic_config
command.revision(alembic_config('sqlite:////tmp/gen.db'), message='describe change', autogenerate=True, rev_id='0002')"
```

(Upgrade `/tmp/gen.db` to the previous head first if it already exists.) Migrations run automatically at startup; a copy of the SQLite file is saved to `/data/backups` before an upgrade.

## Dependencies

`backend/requirements.lock` (runtime) and `backend/requirements-dev.lock` (tests, lint, coverage; only in the `dev` image) pin exact versions for reproducible images. To update: install `backend/` into a fresh `python:3.12-slim-bookworm` venv, `pip freeze`, and copy the result.

## Performance testing

```bash
# 100k real audio files (~1-2 GB, takes a while) in a Docker volume
docker volume create audium-testmusic
docker run --rm -v audium-testmusic:/music audium:dev python -m audium gen-testlib --mode files --tracks 100000 --out /music/testlib

# or: 100k rows directly in the database (seconds; no files, nothing to stream)
docker compose -f docker-compose.dev.yml run --rm dev python -m audium gen-testlib --mode db --tracks 100000

# latency against a running instance
docker exec audium audium loadtest --user admin --password ... --requests 3000 --concurrency 4
```

The load test covers the web API and the Subsonic API (`rest_*` rows: album lists, album details, search, a page of a full library sync, the artist index); for the latter it creates a temporary app password. It fails (exit code 1) if the p95 of either search exceeds 200 ms or more than 1 % of requests fail.

## Frontend

Svelte 5 + Vite + TypeScript in `frontend/`. The production build is served by the backend from `AUDIUM_WEB_DIR` (in the image: `/opt/audium/web`).

```bash
cd frontend
npm ci
npm run dev      # http://localhost:5173, proxies /api to http://127.0.0.1:8080 (AUDIUM_DEV_BACKEND)
npm run lint     # ESLint (typescript-eslint, eslint-plugin-svelte)
npm run format   # Prettier: rewrites the files; npm run format:check only says
npm run check    # svelte-check (types)
npm test         # vitest: queue, format selection, error translation
npm test -- --coverage  # the same with coverage/lcov.info (see Diff coverage)
npm run build    # -> frontend/dist
```

**Lint and format.** ESLint looks for mistakes, Prettier decides how the code looks (`frontend/.prettierrc.json`: 160 columns); both cover `frontend/` only, are pinned to exact versions and fail the frontend stage, warnings included. A rule that does not fit the project is switched off in `frontend/eslint.config.js` with its reason; for a single place, `// eslint-disable-next-line <rule>` under a comment that says why. Prettier breaks long lines in markup, which can put whitespace between two elements or into a text: where that would show (`white-space: pre`, inline elements that must touch), write the markup so that it does not, or mark it `<!-- prettier-ignore -->`.

The commit that reformatted everything is listed in `.git-blame-ignore-revs`. GitHub's blame skips it by itself; for `git blame` on your machine, once: `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Browser checks (`npm run e2e`, Playwright in `frontend/e2e/`) run against an audium with the synthetic library; how to start it: [quality.md](quality.md#running-it-locally). Besides load times and axe they check what used to be looked at by hand after every UI change: console and network errors, one h1 and a page title, keyboard reach, a visible and unhidden focus, no traps, focus back after dialogs, no sideways scrolling at 320 px, nothing cut off or covered, reduced motion (`ui.e2e.ts`, `ui-dialogs.e2e.ts`). A new page goes into `e2e/pages.ts`, a new dialog into `DIALOGS` in `ui-dialogs.e2e.ts`; then it gets all of them. Only a screen reader, the overall look, contrast over pictures and the native apps still need a person (the `ui-pruefer`); see [quality.md](quality.md#ui-checks-what-runs-by-itself-and-what-a-person-still-looks-at). Run a part with `npx playwright test ui.e2e.ts -g "phone"`.

Layout: `src/lib/` holds the API client, router, player and pure logic (`queue.ts`, `playback.ts`, unit-tested); `src/lib/components/` the building blocks (`VirtualList`, `VirtualGrid`, `PlayerBar`, ...); `src/routes/` the pages.

**Building blocks of Entdecken and the overview pages** (`src/lib/components/`). A new section is a call of these, not a heading and a grid written by hand on the page:

| Block | Take it for |
|---|---|
| `Section` | every section: heading, optional "show all" (`all={{ href, label }}`) and other actions (`actions` snippet), content below. `dense` and `plain` are the start page's spacing and link without the arrow. Without a title there is no heading line (a page with one section). |
| `CardGrid` | the grid under a `Section`, for cards and tiles alike: `min` is the narrowest column (160 cards, 200 tiles), two columns on a phone. `sideways` is one row that scrolls (`"phone"`: only on a phone, `scrollKey` remembers where), `start` lets cards of different height keep their own, `wide` makes a broad genre's tile span two columns. No page has its own `.grid`. |
| `Card` | the base of a cover card: link, cover (`art` snippet), title, line below, optional buttons; the play button follows the pointer or focus (`onpeek`). `AutoCard` and the cards of "Wieder reinhören" are this card; a new kind of card passes in what differs and does not repeat the CSS. |
| `CategoryTile` | a tile with a name on a picture or a gradient (a genre, a country, a decade); `GenreTile` is it for an auto-playlist. |
| `FeatureCard` | the one highlighted card of a section ("Noch nie gehört" under "Für dich erstellt"; later "Mix der Woche"). |

Each block has a test next to it (`*.test.ts`). The start bundle is gated (see [quality.md](quality.md)): the start page imports these blocks, so what is rarely needed (a dialog) loads when it opens (`dialogs.svelte.ts`).

The PWA icons in `frontend/public/` and the Android app's icons (`app/src-tauri/icons/android/`, the notification icon in `app/plugin/`) are generated by `frontend/scripts/make_icons.py` (Pillow; run it in the dev container, command in the file). `scripts/android-icons.mjs` copies the Android icons into the generated Android project and checks the APK (app/README.md, Android). The service worker (`frontend/public/sw.js`) is only registered in production builds.

## Tests in the Android app

Some things only go wrong in the Android app, not in a desktop Chrome at phone size: a finger's swipe in the WebView, the top bar under Android's status bar, offline with downloads. `frontend/e2e/android/` tests them in the real app: Playwright drives the WebView of the debug build in an emulator over ADB (`_android`, `device.webView()`). Everything that a desktop Chrome with touch and simulated safe areas can check stays in the normal browser checks (faster, steadier); native parts outside the WebView (widgets, notification, the system's back gesture) are not covered.

```bash
cd frontend
npm run e2e:android                    # server, emulator, build, install, tests
npm run e2e:android -- --skip-build    # with the APK built last time
npm run e2e:android -- --keep          # leave server and emulator running afterwards
npm run e2e:android -- -g "offline"    # anything else goes to Playwright
```

`e2e/android/run.mjs` does it all, the same in CI (`.github/workflows/android-e2e.yml`):

1. **Test server:** the `dev` image (`docker compose -f docker-compose.dev.yml build dev`) with 40 real audio files from `gen-testlib --mode files` in fresh Docker volumes, the account `e2e` (`e2e/android/server.mjs`, test data only), on `127.0.0.1:8096`.
2. **Emulator:** if no device is connected, it creates the AVD `audium-e2e` (system image `system-images;android-37.0;google_apis_playstore;x86_64`, profile `pixel_6`) and starts it without a window (its output goes to `frontend/e2e/.results/android-emulator.log`). After the boot it waits until SystemUI has applied the wallpaper's theme colours: that relaunches every app, about a minute after a boot, and would restart the app's WebView mid-test. A memory card of 256 MB is part of the AVD (`--sdcard`), for the tests of the music folders on a card (`folders.android.ts`); an AVD made earlier has none, and those tests skip until it is deleted (`avdmanager delete avd -n audium-e2e`) and made again. It refuses a device of another API level, and sets screen size (1080x2400) and density (420) and switches animations off, each run.
3. **App:** the debug build for x86_64 (`tauri android build --debug --apk --target x86_64`; generates `app/src-tauri/gen/android` first if missing). Only a debug build's WebView can be driven.
4. **Network:** the app reaches the server as `http://localhost:8095` through `adb reverse`, to a relay in the test process that passes it on to the container. Cutting the relay (with airplane mode) is "offline" in the tests. The emulator's `10.0.2.2` is not used: the app did not reach a local server there.

Each test starts the app with no data (`pm clear`) and logs in like a user. Taps and swipes go through Android's own input (`cmd input`), not the page's. Console errors come from Android's log (`Tauri/Console`), so they include what the page wrote before Playwright was connected.

Two things a test must not take for granted:

- **What Android covers at the top** is the status bar *or* the camera cutout, whichever is higher (`insets.ts`). The emulator puts the pixel_6's cutout on the display after the boot, and in some runs the status bar stays lower than it.
- **Stopping the page's commands** (`quietReload.ts`, for the reload test): Tauri's `invoke` in the page cannot be replaced, assigning to it does nothing. Commands leave through `window.ipc.postMessage`.

Setup, once: Android Studio with its SDK, the NDK and the command-line tools (SDK Manager > SDK Tools), the system image above (SDK Manager > SDK Platforms, Android 37.0, "Google Play Intel x86_64 Atom System Image", or `sdkmanager "system-images;android-37.0;google_apis_playstore;x86_64"`), the Rust target `rustup target add x86_64-linux-android`, and Docker. `run.mjs` finds the SDK in `ANDROID_HOME` or its default place, Java in `JAVA_HOME` or Android Studio's `jbr`, the NDK in `NDK_HOME` or the newest in the SDK. The emulator needs hardware acceleration (Windows: Windows Hypervisor Platform; Linux: KVM).

Troubleshooting:

- **See what the test sees:** with `--keep` the emulator keeps running; open `chrome://inspect` in Chrome on the same machine, the app's WebView is listed there (DevTools, console, network). A window for the emulator: start it yourself before the tests, `emulator -avd audium-e2e`; `run.mjs` then uses it.
- A failed test leaves `error-context.md` (the page as text), `screen.png` (the whole screen, system dialogs included) and `logcat.txt` (Android's log) in `frontend/e2e/.results/android/`; CI uploads that folder and the emulator's log. An app that was relaunched shows up in the log as `is relaunching`.
- "no Android device", "the device has API ...": `adb devices` lists what is connected; with a phone or a second emulator attached, set `ANDROID_SERIAL` to the emulator.
- The test server port is in use: `AUDIUM_E2E_ANDROID_PORT` (default 8095; the container gets the next one).

## CI

`.github/workflows/ci.yml` runs on every push and pull request. The first three jobs each run one stage of [`scripts/check.mjs`](#checking-everything); a new check goes into that script, not into the workflow:

- **backend:** builds the `dev` image stage and runs `ruff check`, `ruff format --check` and `pytest` in it, then checks the [diff coverage](#diff-coverage);
- **frontend:** `npm run lint`, `npm run format:check`, `npm run check`, the script tests and the version check, `npm test`, `npm run build`, then checks the diff coverage;
- **quality:** the performance and accessibility gate on a synthetic library of 100,000+ tracks: API timings and SQL statements, load times, DOM size and bundle size in the browser, an axe scan of every page and of the website, and the UI checks (console, keyboard and focus, layout, motion) of every page and the important dialogs. No value may get worse than its baseline; see [quality.md](quality.md).
- **image:** builds the runtime image for `linux/amd64` and `linux/arm64`. Only for version tags (`v0.1.0`) it is pushed to `ghcr.io/mushroom-media/audium` (tags `0.1.0`, `0.1` and `latest`).

`.github/workflows/app.yml` builds the desktop app for Windows, macOS and Linux, only for changes under `app/` and for `app-v*` tags (see below). The frontend job also checks that server, web UI and app have the same version (`scripts/version.mjs`).

`.github/workflows/android-e2e.yml` runs the tests in the Android app (above) for changes under `app/` or `frontend/`, on a Linux runner with KVM, with the same command and `run.mjs`'s own emulator; `app.yml` runs it for an `app-v*` tag too and creates the draft release only if it passes. There Gradle takes Maven Central's files from Google's mirror (`.github/gradle/`), as Maven Central turns runners away now and then. Runs started by hand (`gh workflow run android-e2e.yml --ref <branch>`) do not cancel each other.

## Releasing

Server, web UI and desktop app are released together and carry **one version**: Settings > About shows the server's and the app's version, so a difference means one of them is behind. `scripts/version.mjs` keeps it in all nine files (`backend/pyproject.toml`, `backend/audium/__init__.py`, which `/api/health` and the Subsonic API report, `frontend/package.json`, `app/package.json`, `app/src-tauri/tauri.conf.json`, `app/src-tauri/Cargo.toml` and their lockfiles); CI fails when they differ or when a tag does not match. A fix in only the server or only the app is still a release of both (a new patch version): the other one simply gets no new changes.

There are two tags per release, `v0.2.1` and `app-v0.2.1`, because the two are published differently: `v*` builds and pushes the image (`ci.yml`) and gets the GitHub release that is "latest" (the install instructions point to it); `app-v*` builds the app into a draft release that is published by hand and only then reaches the installed apps (`app.yml`, below).

1. On a branch: `node scripts/version.mjs set 0.2.1`, move the `Unreleased` entries in `CHANGELOG.md` to a new section `[0.2.1]` (app changes in it too, marked "Desktop app:"). Open a pull request and merge it once CI is green.
2. On the merged `main`, tag both and push the tags: `git tag -a v0.2.1 -m "audium 0.2.1" && git tag -a app-v0.2.1 -m "audium app 0.2.1" && git push origin v0.2.1 app-v0.2.1`.
3. Server: CI tests, builds and pushes the image. Create a GitHub release for `v0.2.1` with the changelog section as text.
4. App: publish its draft release `app-v0.2.1` (below, steps 3 and 4).
5. Only for the very first release: the new package on GHCR is private. Make it public under the repository's *Packages → audium → Package settings → Change visibility*.

`node scripts/version.mjs` shows the current version, `node scripts/version.mjs check [tag]` is the check CI runs, `node --test "scripts/*.test.mjs"` its tests (after `npm ci` in `frontend/`: the diff coverage tests use Prettier).

`docker-compose.yml` uses the `major.minor` tag (`0.1`), so users get bug-fix releases with `docker compose pull`. For a new minor version, change the tag there too.

### Releasing the desktop app

The app (`app/`) has the server's version and is tagged with it (`app-v0.2.1`, step 2 above). `.github/workflows/app.yml` builds the app for changes under `app/` (download the packages from the run's page) and, for an `app-v*` tag, puts them into a draft release: the Windows installer (`…_x64-setup.exe`), the macOS disk image (`…_universal.dmg`, Apple silicon and Intel), the Linux AppImage and .deb package, the signed Android APK ([below](#android-release-key)), the signed update files and `latest.json`. The job "Draft release" checks the version (`scripts/version.mjs check`) and creates the draft first, the builds upload to it, and the job "Update manifest" writes `latest.json` from their signatures.

1. The version is set with the server's (`node scripts/version.mjs set`, above). The workflow refuses an `app-v*` tag that does not match it.
2. The tag `app-v0.2.1` is pushed with the server's (above).
3. Check the draft release on GitHub (the packages, the `.sig` files and `latest.json` with entries for Windows, macOS and Linux), then publish it. **Untick "Set as the latest release"**: "latest" stays the server's release, which the install instructions point to.
4. Publishing starts the job "Publish app update", which copies `latest.json` into the pre-release `app-update` (created on first use). From then on the installed apps find the new version.

Up to 0.1.3 the app had versions of its own; from 0.2.1 on it follows the server. The updater only compares versions (semver), so installed 0.1.x apps update to 0.2.1 like to any newer version. The one exception to "both tags on the same commit" is this switch: `v0.2.1` was tagged before the app had the version, so `app-v0.2.1` goes on the merge commit of the change that set it (`node scripts/version.mjs check app-v0.2.1` must pass there).

Only the Android APK is signed so far (with the key below); the Windows installer and the Mac app are not. Windows SmartScreen warns on first start, and macOS blocks the first start of the Mac app (signed only ad hoc, not notarized) until it is allowed under System Settings > Privacy & Security. Notarizing needs an Apple Developer account (99 $ a year).

#### App updates

The installed app updates itself (`app/src-tauri/src/update.rs`): it looks for `latest.json` in the release `app-update` shortly after starting and then every 6 hours and downloads a newer version in the background.

- **Windows:** the installer runs when the user closes the app. If Windows shuts down with the app open, the next start installs it instead, before the window shows.
- **macOS and the Linux AppImage:** the new app bundle or AppImage replaces the old one right after the download; the running app keeps going, the next start is the new version. Only where the user may replace the file without a password: a .deb package (owned by the package manager) or a Mac app outside a writable folder (on the disk image, or not yet moved out of Downloads) does not update itself, and Settings > About links to the downloads instead.

It never closes by itself while in use. Once an update is ready and the app has not been used for about 30 minutes (nothing plays, the window is not in front, no dialog, nobody types; `frontend/src/lib/idleRestart.ts`), it restarts into the new version (`update_idle_restart`): the page and queue come back from the frontend's storage, size and place from the window state, and the window is created in `setup` (`open_main` in `lib.rs`; `"create": false` in the platform configs) without taking the focus or minimized, as it was. A note older than 10 minutes (`relaunch.json`, the installer did not start the app) is ignored. After a failed restart it does not try again in that session. "Update ready" in the top bar, Settings > Connect apps and Settings > About offer "Restart now". Errors only go to `update.log` in the app's log folder (`%LOCALAPPDATA%\io.github.mushroommedia.audium\logs` on Windows, `~/Library/Logs/io.github.mushroommedia.audium` on macOS, `~/.local/share/io.github.mushroommedia.audium/logs` on Linux).

Updates are checked with an updater signature (minisign, not the Windows code signature). The public key is `plugins.updater.pubkey` in `tauri.conf.json`; the private key is the repository secret `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, empty or unset for a key without a password). Tag builds stop without it. **Keep a backup of the private key**: without it, no installed app accepts an update anymore, and everyone would have to reinstall by hand after a new key. A new key pair: `npx tauri signer generate -w ~/.tauri/audium-updater.key` in `app/`.

To build signed update files locally: `TAURI_SIGNING_PRIVATE_KEY=<path to the key> npx tauri build --config src-tauri/tauri.updater.conf.json` in `app/`.

#### Android release key

An `app-v*` tag also builds the Android app (job "Android release APK" in `app.yml`) as `audium_<version>_android.apk` (64-bit phones) and puts it into the draft release. It is signed with audium's own key; Android installs a new version over an old one only if both have the same key. **Keep a backup of the keystore and its passwords**: without them nobody can update the app without uninstalling it (and losing its data) first. Google Play and F-Droid would need more later (ticket "App-Downloads ohne Sicherheitswarnung").

The key is made once, by hand, and never enters the repository:

```bash
keytool -genkeypair -v -keystore audium-release.jks -alias audium -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 audium-release.jks > audium-release.jks.base64     # macOS: base64 -i audium-release.jks
```

Four repository secrets (Settings > Secrets and variables > Actions): `ANDROID_KEYSTORE_BASE64` (the content of the `.base64` file), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`audium`) and `ANDROID_KEY_PASSWORD`. Tag builds stop without them. Pull requests and `main` build the same release APK unsigned (`audium_<version>_android-unsigned.apk` in the run's artifacts), which cannot be installed but shows that the release build works. `scripts/android-signing.mjs` adds the signing to the generated Android project after `tauri android init`; the job "Check the signature" runs `apksigner verify` and prints the certificate's fingerprint. The release build also allows `http://` to the user's server, like the debug build, because many servers at home have no HTTPS.

### Running a local build

To run a build from this checkout instead of the published image, add the override file: `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build` (image `audium:local`).

On x86_64 the image contains Essentia with TensorFlow (style detection, fingerprints); `--build-arg AUDIUM_ML=0` builds without it. arm64 never has it.
