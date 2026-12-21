# Quality gate: performance and accessibility

audium has to stay fast with large libraries and usable for everybody: with a keyboard, a screen
reader, on a phone, in light and dark mode. A gate in CI (`quality` in `.github/workflows/ci.yml`)
checks this on every pull request and push to `main`. **No measured value may get worse.**

## What is measured

Everything runs on a synthetic library built for it:
`audium gen-testlib --mode db --tracks 100000 --heavy`. That is 105,600 tracks plus the worst cases
of the UI: one artist with 400 albums who also appears on 300 albums of others, playlists of
20,000 and 2,000 tracks, and the user `perf`. The password for that user is in
`backend/audium/devtools/gen_testlib.py`. It is a test library only.

| Check | Where | Gate |
|---|---|---|
| API requests of the heavy pages and of Subsonic apps: artist, its albums and "appears on", library pages and jumps, A–Z index, playlist start and end, a playlist of 20,000 tracks as an M3U8 and a CSV file, a file of 5,000 tracks matched with the library for the import, search, discover and "Noch nie gehört", the library counts of Settings > Library folders, the sidebar's playlists with the saved mixes, `getArtists`, a sync page | `backend/perf/test_api_perf.py` | SQL statements per request ≤ `backend/perf/baseline.json`; median time ≤ the request's budget |
| Load time in the browser: start page, library (tracks, albums, artists, jump far down), artist with 400 albums, its "appears on", album, playlist with 20,000 tracks (start and end), playlist with 2,000, search as you type, discover, a decade's overview, "Noch nie gehört" (with fixed tracks, on discover also a fixed picture for its card: the real ones change every week), Settings > Library folders (until the scan button is ready) | `frontend/e2e/perf.e2e.ts` | time ≤ budget; API requests, covers loaded, DOM elements (in `<body>`: the `<link>`s in `<head>` come and go with lazily loaded pages) ≤ `frontend/e2e/baseline.json` |
| Accessibility (axe, WCAG 2.2 A and AA plus best practices): every page logged in, on desktop light, desktop dark and phone; the login page; the website (en, de) | `frontend/e2e/a11y.e2e.ts` | no rule broken on more elements than in the baseline. The baseline is empty, so no violation at all is allowed |
| What a person used to check by hand after each UI change (below): console and network, structure, keyboard and focus, layout at 320 px, reduced motion; every page on desktop light, desktop dark, phone and 320 px, and the important dialogs and menus | `frontend/e2e/ui.e2e.ts`, `ui-dialogs.e2e.ts` (checks in `ui.ts`) | no finding at all: the test fails and names the element |
| The apps' mixed library (device and server in one list): a library of 100,000 server and 50,000 device tracks, as one list in the server's order; requests per page (the device's library is read once, the server is asked for a few pages around the place), and the same pages of a playlist with the user's own placeholders | `frontend/src/lib/mixedGate.test.ts` (Vitest, counted requests), `backend/perf/test_api_perf.py` (`playlist-placeholders*`) | requests at most what is measured (written in the test, never raised); SQL statements ≤ `backend/perf/baseline.json`. The plain web pages did not get a statement more: the placeholders cost an extra query only when the app asks for them |
| Size of the web UI (JS and CSS, gzip): at start (`dist/index.html` and its static imports, what a phone loads first) and all files (pages loaded later with `import()` included) | `frontend/e2e/bundle.mjs`, `gate.mjs` | at start ≤ baseline +5 % (a normal feature fits, a heavy new library does not); all files ≤ baseline +15 % (a new page adds code, but loaded later it does not slow the start down) |

Times have absolute budgets. CI machines are slower or faster than yours, so a time baseline would
only hold on the machine that wrote it. The deterministic values hold everywhere: SQL statements,
requests, covers, DOM size and axe findings (measured cold: no HTTP cache, no service worker,
fixed scroll positions, the smallest of three runs). Those are what catch most regressions, such as an N+1
query, a list that is no longer virtual, or a page that loads too much. `node e2e/gate.mjs
--timing` also holds the times to the baseline. That is useful locally, on the machine that wrote
the baseline.

## UI checks: what runs by itself and what a person still looks at

Every UI change used to get a look in the browser by the assistant `ui-pruefer`. Most of that is
now a test. The pages come from one list, `frontend/e2e/pages.ts` (`PAGES`, `SCREENS`): a page
added there gets the axe scan and all UI checks below without another line. The dialogs and menus
have their own list, `DIALOGS` in `ui-dialogs.e2e.ts`; an entry runs on every screen unless `screens` names fewer (the device picker only on desktop: on phones its button sits in "Now playing"; the picker opened from there is not checked yet).

| What is checked | Test | How |
|---|---|---|
| No console error, no uncaught exception | `ui.e2e.ts` (each page, 4 screens), `ui-dialogs.e2e.ts` (each dialog) | listens from opening the page until it has loaded everything it asked for |
| No failed request: 4xx, 5xx, aborted loading | same | the same; only the event stream is left out (it stays open for good). Dialogs that play: the synthetic library has no audio, so the stream's errors are expected there |
| Exactly one heading of level 1, a page title "<page> – audium", one `main`, a navigation | `ui.e2e.ts` | `structure()` |
| Every button, link and field has a name; alt texts; contrast of text; ARIA | `a11y.e2e.ts` (axe: `button-name`, `link-name`, `label`, `image-alt`, `color-contrast`, ...) | axe on every page, 3 screens, through the gate; 320 px and the open dialogs in `ui*.e2e.ts`, where any finding fails |
| Every control can be reached with Tab (WCAG 2.1.1) | `ui.e2e.ts`, `ui-dialogs.e2e.ts` | `unreachable()`: no control (native or ARIA role) is taken out of the tab order, except in a group with a roving tabindex, and no area with a pointer cursor holds nothing focusable (clickable with the mouse only). Plus the walk: Tab up to 120 times from the start, Shift+Tab 40 times back from there and 40 times from the end of the page |
| Visible focus with a contrast of 3:1 (2.4.7, 1.4.11) | same | each element the walk reaches has an outline or box shadow (on it or a wrapper up to two levels up, for `:focus-within`), measured against the colour behind it |
| Focus never hidden (2.4.11) | same | each focused element is in the window and not under other content (a sticky head, the player) |
| No keyboard trap; dialogs keep the focus inside | same | Tab moves on each time and only comes round through the start; in a dialog it stays in (a modal `<dialog>` may let it out to the browser once) |
| Focus goes into a dialog or menu and back to its opener | `ui-dialogs.e2e.ts`, `keyboard.e2e.ts`, `contextmenu.e2e.ts` | opened with Enter, closed with Escape |
| Skip link, live region, page title in the tab | `keyboard.e2e.ts` | |
| Settings > Library folders while a scan runs (queued, running, total unknown): the progress bar has a name, axe finds nothing | `settings-scan.e2e.ts` | the scan job is a fixed answer (`scan.ts`) |
| The last step of the first-run dialog while the first scan runs (queued, running): the progress bar has a name, axe finds nothing | `setup-scan.e2e.ts` | the answers of the setup and the scan job are fixed (`scan.ts`); nothing real is completed or scanned |
| The apps' welcome assistant (first start): every screen on both ways passes axe, keyboard, focus, layout and motion checks on desktop light and dark, phone and 320 px; the way back, skipping, "seen", the error for a server that does not answer, English | `welcome.e2e.ts` | the assistant is only in the apps, so the test serves the app build (`npm run build:app`, `dist-app`) from a server of its own and needs no audium server; no finding at all. The Android app's own run is `e2e/android/welcome.android.ts` ([development.md](development.md#tests-in-the-android-app)) |
| No sideways scrolling at 320 px (1.4.10) | `ui.e2e.ts` (screen `narrow`) | the document and no scroll area is wider than it may be; a row made to scroll sideways (a shelf of covers) may |
| Nothing cut off or covered; landmarks apart (player, queue, navigation, page) | `ui.e2e.ts` (each screen), `ui-dialogs.e2e.ts` | `layout()`: no control or heading cut off by a container that does not scroll (text shortened with "…" is fine), none outside the window sideways, the middle of each control in view belongs to it, the landmarks do not overlap |
| The window itself never scrolls (app and web) | `frame.e2e.ts` | |
| Contrast over the cover in "Now playing" (1.4.3, 1.4.11): texts, buttons, focus rings and both bars, over white, black and saturated covers, desktop and phone, light and dark | `nowplaying-contrast.e2e.ts` | the page is photographed with its texts and icons hidden; each text, icon and focus ring is held against every pixel behind it (alpha and opacity included), the bars at one point of the played part and one of the rest |
| Target size at least 24 px (2.5.8) | `a11y.e2e.ts` and at 320 px `ui.e2e.ts` | axe `target-size` |
| `prefers-reduced-motion` is followed (2.3.3) | `ui.e2e.ts`, `ui-dialogs.e2e.ts` | all UI checks run with reduced motion; no animation or transition runs longer than a moment, on a page or in a just opened dialog (the bar of a task without known end may) |
| Light and dark theme, phone and desktop | all of the above | `SCREENS` and `NARROW` in `pages.ts` |

`ui-selftest.e2e.ts` plants one fault of each kind in a page and makes sure the checks find it,
so a check that went blind fails too. What the checks cannot see: content laid over a control
with `pointer-events: none` (the hit test looks through it), and contrast over pictures.

Settings > Library folders changes with the scan the server may be running (it starts one at its start), so the gate, the UI checks and the load time pin it to "no scan running" with a fixed answer of the jobs list (`fixed` in `pages.ts`, `scan.ts`); the running states are checked in `settings-scan.e2e.ts`.

The UI checks fail on any finding; there is no baseline for them. They are deterministic: fixed
test data, reduced motion (the app then has no animations), and they wait for conditions (the
requests have finished, a transition has ended), never for a fixed time. Visual regression
(comparing screenshots) is not part of it: covers, fonts and anti-aliasing differ between machines
and Chromium versions, so the pictures would not be identical on CI and locally; the checks above
measure the layout instead.

**Still for a person (`ui-pruefer` or by hand):** how it sounds with a real screen reader (NVDA,
VoiceOver, TalkBack: order, announcements, whether the names make sense), whether it looks right as
a whole (alignment, spacing, consistency, texts), contrast over pictures (text and focus ring on
covers; the checks skip a colour behind which lies an image), behaviour on real touch devices, and
the native clients (Tauri, Android), which these tests do not run (the welcome assistant is opened in the app build in a browser, not in the real shell).

## Running it locally

```bash
node scripts/check.mjs quality
```

does all of it, as CI does: a fresh library, the API checks, the builds, audium on a free port, the
browser checks and the gate ([development.md](development.md#checking-everything)). To repeat new or
changed browser tests: `--repeat 10`.

Requests, covers and SQL statements are the same on Windows as on CI. DOM elements are not quite:
some pages count 3 more, on Windows (each time so far) and now and then on CI too (which pages
differs from run to run there). It is within the allowed 2 %, on the smallest of these pages (a
decade's overview) just: there, one element more can fail on Windows and still pass in CI. CI
decides; do not raise the baseline for it.

To work on single checks, set up the parts yourself and keep them running:

The baselines hold only on a library that `gen-testlib` made alone, as CI makes it on every run.
`docker volume create` quietly reuses a volume of the same name, and a library added to an older
one (a dev library with its own tracks and users) changes the counts: the test playlists are
sampled from more tracks and load other covers, and Discover shows what the extra tracks add. `gen-testlib` therefore
refuses a data folder that holds another library. If the gate fails locally on unchanged `main`
while CI passes, start with a new volume.

```bash
# once: the synthetic library in a new Docker volume (about 3 to 8 minutes)
docker volume rm audium-perfdata 2>/dev/null; docker volume create audium-perfdata
docker run --rm -v audium-perfdata:/data -v "$PWD/backend:/src/backend" -e AUDIUM_DATA_DIR=/data \
  audium:dev python -m audium gen-testlib --mode db --tracks 100000 --heavy

# API
docker run --rm -v audium-perfdata:/perf -v "$PWD/backend:/src/backend" audium:dev pytest perf -q -s

# browser: build, start audium on :8099 with that library, test, gate
(cd frontend && npm run build) && SKIP_DOWNLOADS=1 node website/build.mjs
docker run -d --name audium-perf -p 8099:8080 -v audium-perfdata:/data -v "$PWD/backend:/src/backend" \
  -v "$PWD/frontend/dist:/web:ro" -e AUDIUM_DATA_DIR=/data -e AUDIUM_WEB_DIR=/web \
  -e AUDIUM_ANALYSIS_ENABLED=false -e AUDIUM_SCAN_INTERVAL_MINUTES=0 audium:dev python -m audium serve
cd frontend && npx playwright install chromium && npm run e2e && npm run gate
```

On Windows (Git Bash), put `MSYS_NO_PATHCONV=1` in front of the `docker run` lines.

## Load test with a bigger library (local only)

How long does audium take with more than the gate's 100,000 tracks? `scripts/perf-local.sh`
answers that on your machine. It is not part of CI and fails nothing: it only measures.

```bash
scripts/perf-local.sh                  # 200,000 tracks
scripts/perf-local.sh --tracks 500000  # another size
scripts/perf-local.sh --fresh          # generate the library anew
scripts/perf-local.sh --keep           # leave audium running on http://localhost:8098 to click around
```

It generates the library once into its own Docker volume (`audium-perf-local-<tracks>`, a few
minutes; later runs reuse it), times every API request of the heavy pages and the load times in
the browser, and writes a table to `.perf-local/report-<tracks>.md`: each page and request with
its time, the budget made for 100,000 tracks, and whether it is over.

The library also holds light counterparts of the heavy cases (`gen-testlib --scenarios`): an
artist with a single track next to the one with 400 albums and 300 appearances, a single next to
a 200-track box set, a 1-track playlist next to those of 2,000 and 20,000, a search with exactly
one hit next to one with many. The section "Same speed?" puts each pair side by side; a heavy
case that takes more than twice as long (and more than 50 ms longer) is marked. A library made
before gets these cases added on the next run. Needs Docker and Node; on
Windows run it in Git Bash. Remove a library with `docker volume rm audium-perf-local-<tracks>`.

## When the gate fails

- **A value got worse:** fix the cause. The gate prints what changed. The test output names the
  elements axe complains about and why, and on CI the results are attached to the run.
- **A value got better:** `npm run gate -- --update` (browser) or
  `AUDIUM_PERF_UPDATE=1 pytest perf` (API) lowers the baseline. They never raise it.
- **A deliberate change makes a value bigger** (a new feature that needs one more request):
  `npm run gate -- --accept`, or edit `backend/perf/baseline.json`. Say why in the commit. A
  reviewer decides; the gate never gets looser on its own.
- **A new page or heavy endpoint:** add a step to `perf.e2e.ts` / `test_api_perf.py` and the page
  to `PAGES` in `e2e/pages.ts` (axe and the UI checks), then `--update` to record its first values.
  A new dialog goes into `DIALOGS` in `ui-dialogs.e2e.ts`.
- **A UI check fails:** its message names the check (`keyboard`, `layout`, `structure`, `motion`,
  `unreachable`, `console`, `axe`, `focusReturn`) and the element. Fix the page; the checks have
  no baseline to raise.

## Rules that came out of it

- Track rows are not buttons: they hold links and buttons. The number at the start is the play
  button, which keyboards and screen readers use. On phones it is visually hidden but stays
  focusable.
- `VirtualList` puts `role="list"` on the rows' container, not on the scroller, because a
  header above the rows holds headings and buttons.
- Text colours meet 4.5:1 in both themes. `--text-faint` is for text too, not only decoration.
- Links in lists have a hit area of at least 24 px in height (WCAG 2.5.8).
- The layout check (`layout` in `e2e/ui.ts`) measures at rest: it waits until the geometry of the page
  has not changed in three checks 30 ms apart (not with requestAnimationFrame: a test with a paused fake clock has none). A page that sizes one part by what it measures of another (the
  spacer under the floating head of the library on phones, which a ResizeObserver reports) is one
  rendering step behind right after its data arrives; a script running in that moment saw rows under
  the head that nobody sees painted, and failed the check now and then on slow CI machines.
