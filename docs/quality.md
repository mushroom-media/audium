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
| API requests of the heavy pages and of Subsonic apps: artist, its albums and "appears on", library pages and jumps, A–Z index, playlist start and end, search, discover and "Noch nie gehört", the library counts of Settings > Library folders, the sidebar's playlists with the saved mixes, `getArtists`, a sync page | `backend/perf/test_api_perf.py` | SQL statements per request ≤ `backend/perf/baseline.json`; median time ≤ the request's budget |
| Load time in the browser: start page, library (tracks, albums, artists, jump far down), artist with 400 albums, its "appears on", album, playlist with 20,000 tracks (start and end), playlist with 2,000, search as you type, discover, a decade's overview, "Noch nie gehört" (with fixed tracks: the real ones change every week), Settings > Library folders (until the scan button is ready) | `frontend/e2e/perf.e2e.ts` | time ≤ budget; API requests, covers loaded, DOM elements (in `<body>`: the `<link>`s in `<head>` come and go with lazily loaded pages) ≤ `frontend/e2e/baseline.json` |
| Accessibility (axe, WCAG 2.2 A and AA plus best practices): every page logged in, on desktop light, desktop dark and phone; the login page; the website (en, de) | `frontend/e2e/a11y.e2e.ts` | no rule broken on more elements than in the baseline. The baseline is empty, so no violation at all is allowed |
| Size of the web UI (JS and CSS, gzip): at start (`dist/index.html` and its static imports, what a phone loads first) and all files (pages loaded later with `import()` included) | `frontend/e2e/bundle.mjs`, `gate.mjs` | each ≤ baseline (+5 %: a normal feature fits, a heavy new library does not) |

Times have absolute budgets. CI machines are slower or faster than yours, so a time baseline would
only hold on the machine that wrote it. The deterministic values hold everywhere: SQL statements,
requests, covers, DOM size and axe findings (measured cold: no HTTP cache, no service worker,
fixed scroll positions, the smallest of three runs). Those are what catch most regressions, such as an N+1
query, a list that is no longer virtual, or a page that loads too much. `node e2e/gate.mjs
--timing` also holds the times to the baseline. That is useful locally, on the machine that wrote
the baseline.

## Running it locally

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
  to `a11y.e2e.ts`, then `--update` to record its first values.

## Rules that came out of it

- Track rows are not buttons: they hold links and buttons. The number at the start is the play
  button, which keyboards and screen readers use. On phones it is visually hidden but stays
  focusable.
- `VirtualList` puts `role="list"` on the rows' container, not on the scroller, because a
  header above the rows holds headings and buttons.
- Text colours meet 4.5:1 in both themes. `--text-faint` is for text too, not only decoration.
- Links in lists have a hit area of at least 24 px in height (WCAG 2.5.8).
