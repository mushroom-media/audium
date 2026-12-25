"""API performance gate on the synthetic library (`audium gen-testlib --mode db --heavy`).

    docker compose -f docker-compose.dev.yml run --rm -e AUDIUM_PERF_DATA=/perf dev pytest perf

Every request the heavy pages of the web UI and the Subsonic apps make is timed (median of RUNS
warm runs) and its SQL statements are counted. The gate (see docs/quality.md):
- the time stays within the request's budget (absolute: the CI machines differ from yours),
- the number of SQL statements never grows beyond perf/baseline.json (deterministic: catches
  N+1 queries and lost fast paths on any machine).
AUDIUM_PERF_UPDATE=1 lowers the baseline to what was measured (it never raises it; to accept more
statements on purpose, edit the file and say why in the commit).
"""

import json
import os
import statistics
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event

from audium.config import Settings
from audium.db.engine import Database
from audium.devtools.gen_testlib import BOX_ALBUM, HEAVY_ARTIST, PERF_PASSWORD, PERF_USER, SOLO_ARTIST
from audium.main import create_app

DATA = Path(os.environ.get("AUDIUM_PERF_DATA", "/perf"))
BASELINE = Path(__file__).with_name("baseline.json")
RUNS = 5
# AUDIUM_PERF_REPORT=<file>: only measure, no budgets or baseline (scripts/perf-local.sh, e.g. on
# a bigger library than the budgets are made for), and write the results there as JSON.
REPORT = os.environ.get("AUDIUM_PERF_REPORT")

pytestmark = pytest.mark.skipif(
    not (DATA / "audium.db").is_file(), reason=f"no synthetic library in {DATA} (audium gen-testlib --heavy)"
)


class Counter:
    def __init__(self) -> None:
        self.n = 0

    def __call__(self, *_args) -> None:
        self.n += 1


@pytest.fixture(scope="module")
def perf():
    settings = Settings(data_dir=DATA, music_dir=Path("/music"), log_format="console", analysis_enabled=False)
    db = Database(settings.db_url)
    counter = Counter()
    event.listen(db.engine, "before_cursor_execute", counter)
    app = create_app(settings, db)
    with TestClient(app, headers={"X-Requested-With": "perf"}) as client:
        res = client.post("/api/v1/auth/login", json={"username": PERF_USER, "password": PERF_PASSWORD})
        assert res.status_code == 200, res.text
        api = "/api/v1"
        artist = client.get(f"{api}/artists", params={"q": HEAVY_ARTIST, "limit": 1}).json()["items"][0]["id"]
        album = client.get(f"{api}/albums", params={"artist_id": artist, "limit": 1}).json()["items"][0]["id"]
        lists = {p["name"]: p["id"] for p in client.get(f"{api}/playlists").json()}
        tracks_total = client.get(f"{api}/tracks", params={"limit": 1}).json()["total"]
        created = client.post(f"{api}/auth/app-passwords", json={"name": "perf"}).json()
        ids = {"artist": artist, "album": album, "big": lists["Perf 20000"], "tracks": tracks_total}
        # a playlist file of 5,000 tracks of the library for the import (its own CSV export, so every line is a match)
        export = client.get(f"{api}/playlists/{ids['big']}/export", params={"format": "csv"}).content
        ids["import_file"] = b"\n".join(export.splitlines()[:5001])
        # the light counterparts (a library made with --scenarios, scripts/perf-local.sh)
        solo = client.get(f"{api}/artists", params={"q": SOLO_ARTIST, "limit": 1}).json()["items"]
        box = client.get(f"{api}/albums", params={"q": BOX_ALBUM, "limit": 1}).json()["items"]
        if solo and box and "Perf 1" in lists:
            single = client.get(f"{api}/albums", params={"artist_id": solo[0]["id"], "limit": 1}).json()["items"]
            ids |= {"solo": solo[0]["id"], "single": single[0]["id"], "box": box[0]["id"], "tiny": lists["Perf 1"]}
        yield client, counter, ids, created["password"]
        client.delete(f"{api}/auth/app-passwords/{created['id']}")
    db.dispose()


def subsonic(app_password: str) -> dict:
    import hashlib

    salt = "perfsalt"
    token = hashlib.md5((app_password + salt).encode()).hexdigest()  # noqa: S324 - Subsonic protocol
    return {"u": PERF_USER, "t": token, "s": salt, "v": "1.16.1", "c": "perf", "f": "json"}


# name -> (budget in ms, request); the request gets the ids of the synthetic library
API = "/api/v1"
SCENARIOS = {
    # artist page (Artist.svelte): the artist, its albums, the albums it appears on
    "artist": (150, lambda i: (f"{API}/artists/{i['artist']}", {})),
    "artist-top-tracks": (150, lambda i: (f"{API}/artists/{i['artist']}/top-tracks", {"limit": 10})),
    "artist-albums": (250, lambda i: (f"{API}/albums", {"artist_id": i["artist"], "sort": "year", "limit": 500})),
    "artist-appears-on": (
        250,
        lambda i: (f"{API}/albums", {"appears_on": i["artist"], "sort": "year", "order": "desc", "limit": 200}),
    ),
    "album": (150, lambda i: (f"{API}/albums/{i['album']}", {})),
    # library (Library.svelte): first pages, a jump far down, the A-Z index
    "tracks-first": (150, lambda i: (f"{API}/tracks", {"sort": "title", "limit": 100})),
    "tracks-jump": (200, lambda i: (f"{API}/tracks", {"sort": "title", "offset": i["tracks"] * 6 // 10, "limit": 100})),
    "tracks-added-jump": (
        200,
        lambda i: (f"{API}/tracks", {"sort": "added", "offset": i["tracks"] * 6 // 10, "limit": 100}),
    ),
    "tracks-filter": (250, lambda i: (f"{API}/tracks", {"sort": "title", "q": "ka", "limit": 100})),
    "tracks-letters": (200, lambda i: (f"{API}/tracks/letters", {})),
    "albums-first": (150, lambda i: (f"{API}/albums", {"sort": "title", "limit": 100})),
    "albums-by-artist-jump": (200, lambda i: (f"{API}/albums", {"sort": "artist", "offset": 5000, "limit": 100})),
    "albums-letters": (200, lambda i: (f"{API}/albums/letters", {})),
    "artists-first": (150, lambda i: (f"{API}/artists", {"limit": 100})),
    "artists-letters": (200, lambda i: (f"{API}/artists/letters", {})),
    # playlist of 20,000 tracks (Playlist.svelte): its head, the first page, the last page
    "playlist": (150, lambda i: (f"{API}/playlists/{i['big']}", {})),
    "playlist-first": (200, lambda i: (f"{API}/playlists/{i['big']}/items", {"limit": 100})),
    "playlist-end": (200, lambda i: (f"{API}/playlists/{i['big']}/items", {"offset": 19_900, "limit": 100})),
    # the apps' mixed library (ticket "gemeinsame Bibliothek"): the same pages with the user's own
    # placeholders (a playlist item without a track). Statements stay at what they are plus the
    # one that reads the items apart from their tracks.
    "playlist-placeholders": (150, lambda i: (f"{API}/playlists/{i['big']}", {"placeholders": "true"})),
    "playlist-placeholders-first": (
        200,
        lambda i: (f"{API}/playlists/{i['big']}/items", {"limit": 100, "placeholders": "true"}),
    ),
    "playlist-placeholders-end": (
        200,
        lambda i: (f"{API}/playlists/{i['big']}/items", {"offset": 19_900, "limit": 100, "placeholders": "true"}),
    ),
    "playlists-placeholders-sidebar": (
        150,
        lambda i: (f"{API}/playlists", {"include": "subscriptions", "placeholders": "true"}),
    ),
    # playlists as files: the whole playlist of 20,000 tracks out; a file of 5,000 tracks matched with
    # the library of 100,000 (nothing is saved)
    "playlist-export-m3u8": (1500, lambda i: (f"{API}/playlists/{i['big']}/export", {"format": "m3u8"})),
    "playlist-export-csv": (1500, lambda i: (f"{API}/playlists/{i['big']}/export", {"format": "csv"})),
    "playlist-import-preview": (8000, lambda i: (f"{API}/playlists/import/preview", {"filename": "perf.csv"})),
    # search as you type, home, discover
    "search": (200, lambda i: (f"{API}/search", {"q": "heavy al", "limit": 20})),
    "search-short": (200, lambda i: (f"{API}/search", {"q": "ka", "limit": 20})),
    "home-albums": (150, lambda i: (f"{API}/albums", {"sort": "added", "limit": 12})),
    "discover": (250, lambda i: (f"{API}/autoplaylists", {})),
    "discover-never-heard": (250, lambda i: (f"{API}/discover/never-heard", {})),
    # the apps' automatic downloads: a list for 2 GB (a POST: the body names the downloads)
    "discover-auto-downloads": (600, lambda i: (f"{API}/discover/auto-downloads", {"limit_mb": 2000})),
    # Settings > Library folders: the library counts (kept until the library changes)
    "admin-stats": (100, lambda i: (f"{API}/admin/stats", {})),
    # the sidebar: own playlists with the saved auto-playlists (one request on every page)
    "playlists-sidebar": (150, lambda i: (f"{API}/playlists", {"include": "subscriptions"})),
    # Subsonic apps
    "rest-getArtists": (400, lambda i: ("/rest/getArtists", {})),
    "rest-getAlbumList2": (
        200,
        lambda i: ("/rest/getAlbumList2", {"type": "alphabeticalByName", "size": 50, "offset": 4000}),
    ),
    "rest-search3": (200, lambda i: ("/rest/search3", {"query": "heavy", "songCount": 20})),
    "rest-search3-sync": (
        400,
        lambda i: (
            "/rest/search3",
            {"query": "", "songCount": 500, "songOffset": 60_000, "albumCount": 0, "artistCount": 0},
        ),
    ),
}

# The light counterparts of the heavy cases, only in a library made with --scenarios: a big
# artist, album, playlist or search should answer about as fast as a tiny one.
SCENARIOS |= {
    "artist-solo": (150, lambda i: (f"{API}/artists/{i['solo']}", {})),
    "artist-solo-albums": (250, lambda i: (f"{API}/albums", {"artist_id": i["solo"], "sort": "year", "limit": 500})),
    "artist-solo-appears-on": (
        250,
        lambda i: (f"{API}/albums", {"appears_on": i["solo"], "sort": "year", "order": "desc", "limit": 200}),
    ),
    "album-single": (150, lambda i: (f"{API}/albums/{i['single']}", {})),
    "album-box": (150, lambda i: (f"{API}/albums/{i['box']}", {})),
    "playlist-1": (150, lambda i: (f"{API}/playlists/{i['tiny']}", {})),
    "playlist-1-first": (200, lambda i: (f"{API}/playlists/{i['tiny']}/items", {"limit": 100})),
    "search-unique": (200, lambda i: (f"{API}/search", {"q": "zyxwvut", "limit": 20})),
}
NEEDS_SCENARIOS = {"solo", "single", "box", "tiny"}
POSTS = {"discover-auto-downloads"}  # sent as POST with the parameters as JSON body
FILE_POSTS = {"playlist-import-preview": "import_file"}  # a file as the body, the parameters in the URL

results: dict[str, dict] = {}


@pytest.mark.parametrize("name", list(SCENARIOS))
def test_request(perf, name):
    client, counter, ids, app_password = perf
    budget, make = SCENARIOS[name]
    try:
        path, params = make(ids)
    except KeyError as missing:
        if missing.args[0] in NEEDS_SCENARIOS:
            pytest.skip("library without --scenarios")
        raise
    if path.startswith("/rest/"):
        params = {**params, **subsonic(app_password)}
    times = []
    statements = 0
    for run in range(RUNS + 1):  # the first run warms the caches and does not count
        counter.n = 0
        started = time.perf_counter()
        if name in FILE_POSTS:
            res = client.post(path, params=params, content=ids[FILE_POSTS[name]])
        elif name in POSTS:
            res = client.post(path, json=params)
        else:
            res = client.get(path, params=params)
        elapsed = (time.perf_counter() - started) * 1000
        assert res.status_code == 200, res.text[:300]
        if run:
            times.append(elapsed)
            statements = counter.n
    ms = statistics.median(times)
    results[name] = {"ms": round(ms, 1), "statements": statements, "budget_ms": budget}
    print(f"{name}: {ms:.1f} ms, {statements} statements")
    if REPORT:
        return  # only measure (scripts/perf-local.sh): the report shows what is over
    baseline = json.loads(BASELINE.read_text()) if BASELINE.is_file() else {}
    if name in baseline:
        allowed = baseline[name]["statements"]
        assert statements <= allowed, f"{name}: {statements} SQL statements, the baseline allows {allowed}"
    assert ms <= budget, f"{name}: {ms:.0f} ms, budget {budget} ms"


def teardown_module(_module):
    if REPORT and results:
        Path(REPORT).write_text(json.dumps(results, indent=1) + "\n")
        return
    if os.environ.get("AUDIUM_PERF_UPDATE") != "1" or not results:
        return
    baseline = json.loads(BASELINE.read_text()) if BASELINE.is_file() else {}
    for name, r in results.items():
        old = baseline.get(name)
        statements = min(r["statements"], old["statements"]) if old else r["statements"]
        baseline[name] = {"statements": statements, "ms_measured": r["ms"], "budget_ms": r["budget_ms"]}
    BASELINE.write_text(json.dumps(dict(sorted(baseline.items())), indent=1) + "\n")
