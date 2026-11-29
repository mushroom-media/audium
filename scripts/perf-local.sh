#!/usr/bin/env bash
# Local load test: how long audium takes with a big library (default 200,000 tracks).
# Only for your machine, not part of CI (the CI gate, docs/quality.md, uses 100,000 tracks and
# fixed budgets). Needs Docker and Node; on Windows run it in Git Bash.
#
#   scripts/perf-local.sh                  200,000 tracks (the library is generated once and kept)
#   scripts/perf-local.sh --tracks 500000  another size (its own library)
#   scripts/perf-local.sh --fresh          generate the library anew
#   scripts/perf-local.sh --keep           leave audium running afterwards (http://localhost:8098,
#                                          user "perf", password in backend/audium/devtools/gen_testlib.py)
#
# It measures every request of the heavy pages (API, server side) and the load times in the
# browser (Chromium), and writes the report to .perf-local/report-<tracks>.md.
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash: keep the container paths as they are

TRACKS=200000
FRESH=0
KEEP=0
while [ $# -gt 0 ]; do
  case "$1" in
    --tracks) TRACKS="$2"; shift 2 ;;
    --fresh) FRESH=1; shift ;;
    --keep) KEEP=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VOLUME="audium-perf-local-$TRACKS"
NAME="audium-perf-local"
PORT=8098
OUT="$ROOT/.perf-local"
mkdir -p "$OUT"
step() { printf '\n== %s\n' "$*"; }

step "Image (dev stage)"
docker build -q --target dev -t audium:dev . >/dev/null

if [ "$FRESH" = 1 ]; then docker volume rm -f "$VOLUME" >/dev/null; fi
if ! docker run --rm -v "$VOLUME:/data" audium:dev test -f /data/audium.db 2>/dev/null; then
  step "Library with $TRACKS tracks (once; takes a few minutes)"
  docker volume create "$VOLUME" >/dev/null
  docker run --rm -v "$VOLUME:/data" -v "$ROOT/backend:/src/backend" -e AUDIUM_DATA_DIR=/data \
    audium:dev python -m audium gen-testlib --mode db --tracks "$TRACKS" --heavy --scenarios
  docker run --rm -v "$VOLUME:/data" audium:dev touch /data/.perf-scenarios
else
  step "Library with $TRACKS tracks: already there ($VOLUME; --fresh makes it anew)"
  if ! docker run --rm -v "$VOLUME:/data" audium:dev test -f /data/.perf-scenarios; then
    step "Adding the light cases to it (artist with one track, box set, 1-track playlist)"
    docker run --rm -v "$VOLUME:/data" -v "$ROOT/backend:/src/backend" -e AUDIUM_DATA_DIR=/data \
      audium:dev python -m audium gen-testlib --mode db --tracks 0 --scenarios
    docker run --rm -v "$VOLUME:/data" audium:dev touch /data/.perf-scenarios
  fi
fi

step "API: every request of the heavy pages"
docker run --rm -v "$VOLUME:/perf" -v "$ROOT/backend:/src/backend" \
  -e AUDIUM_PERF_REPORT=/src/backend/perf/.report.json audium:dev pytest perf -q -p no:cacheprovider >/dev/null || true
mv -f backend/perf/.report.json "$OUT/api-$TRACKS.json"

step "Web UI: build"
(cd frontend && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npm run build >/dev/null)

step "audium on http://localhost:$PORT"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p "$PORT:8080" -v "$VOLUME:/data" -v "$ROOT/backend:/src/backend" \
  -v "$ROOT/frontend/dist:/web:ro" -e AUDIUM_DATA_DIR=/data -e AUDIUM_WEB_DIR=/web \
  -e AUDIUM_ANALYSIS_ENABLED=false -e AUDIUM_SCAN_INTERVAL_MINUTES=0 audium:dev python -m audium serve >/dev/null
stop() { [ "$KEEP" = 1 ] || docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap stop EXIT
curl -sf --retry 60 --retry-delay 2 --retry-all-errors "http://localhost:$PORT/api/health" >/dev/null

step "Browser: load times of the heavy pages"
(cd frontend && npx playwright install chromium >/dev/null &&
  AUDIUM_E2E_URL="http://localhost:$PORT" AUDIUM_PERF_REPORT=1 npx playwright test perf --reporter=dot) || true
rm -rf "$OUT/browser-$TRACKS" && cp -r frontend/e2e/.results/metrics "$OUT/browser-$TRACKS"

step "Report"
node scripts/perf-report.mjs "$TRACKS" ".perf-local/api-$TRACKS.json" ".perf-local/browser-$TRACKS" | tee "$OUT/report-$TRACKS.md"
echo
echo "Saved: .perf-local/report-$TRACKS.md"
[ "$KEEP" = 1 ] && echo "audium keeps running on http://localhost:$PORT (stop: docker rm -f $NAME)"
exit 0
