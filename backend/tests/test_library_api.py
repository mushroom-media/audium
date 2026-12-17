import pytest

from audium.db.state import bump_library_generation
from audium.devtools.gen_testlib import generate_db
from audium.services import library as lib
from audium.util import norm
from tests.conftest import cover_bytes, tags


@pytest.fixture
def big(settings, db, admin_client):
    """~1500 synthetic tracks written through the scanner's write path."""
    generate_db(settings, 1500, seed=3)
    return admin_client


def _walk(client, path, **params):
    items, cursor, pages = [], None, 0
    while True:
        r = client.get(path, params={**params, **({"cursor": cursor} if cursor else {})})
        assert r.status_code == 200, r.text
        body = r.json()
        items += body["items"]
        pages += 1
        cursor = body["next_cursor"]
        if not cursor:
            return items, body["total"], pages


@pytest.mark.parametrize("sort", ["title", "added", "year"])
def test_track_cursor_walk_is_complete_and_ordered(big, sort):
    items, total, pages = _walk(big, "/api/v1/tracks", sort=sort, limit=200)
    assert total == 1500
    assert len(items) == 1500
    assert len({t["id"] for t in items}) == 1500
    assert pages == 8
    if sort == "title":
        keys = [(norm(t["title"]), t["id"]) for t in items]
        assert keys == sorted(keys)
    if sort == "year":
        years = [t["year"] or 0 for t in items]
        assert years == sorted(years, reverse=True)  # newest first by default


def test_offset_jump_matches_cursor_walk(big):
    walked, _, _ = _walk(big, "/api/v1/tracks", sort="title", limit=100)
    page = big.get("/api/v1/tracks", params={"sort": "title", "offset": 700, "limit": 100}).json()
    assert [t["id"] for t in page["items"]] == [t["id"] for t in walked[700:800]]
    # continuing from the jump with its cursor yields the following slice
    nxt = big.get("/api/v1/tracks", params={"sort": "title", "cursor": page["next_cursor"], "limit": 100}).json()
    assert [t["id"] for t in nxt["items"]] == [t["id"] for t in walked[800:900]]


def test_order_asc_desc_are_mirrors(big):
    asc, _, _ = _walk(big, "/api/v1/albums", sort="artist", order="asc", limit=150)
    desc, _, _ = _walk(big, "/api/v1/albums", sort="artist", order="desc", limit=150)
    assert [a["id"] for a in asc] == [a["id"] for a in reversed(desc)]


@pytest.mark.parametrize("path", ["/api/v1/albums", "/api/v1/artists"])
def test_album_and_artist_walks(big, path):
    items, total, _ = _walk(big, path, limit=100)
    assert len(items) == total > 0
    assert len({i["id"] for i in items}) == total


def test_bad_cursors_are_rejected(big):
    page = big.get("/api/v1/tracks", params={"sort": "title", "limit": 10}).json()
    assert big.get("/api/v1/tracks", params={"cursor": "garbage"}).status_code == 400
    r = big.get("/api/v1/tracks", params={"sort": "added", "cursor": page["next_cursor"]})
    assert r.status_code == 400  # cursor belongs to another sort
    assert big.get("/api/v1/tracks", params={"sort": "nope"}).status_code == 422
    assert big.get("/api/v1/tracks", params={"limit": 501}).status_code == 422


@pytest.mark.parametrize("sort", ["title", "year"])
def test_track_ids_match_the_list_and_load_back(big, sort):
    walked, _, _ = _walk(big, "/api/v1/tracks", sort=sort, limit=500)
    ids = big.get("/api/v1/tracks/ids", params={"sort": sort}).json()
    assert ids == [t["id"] for t in walked]
    pick = [ids[900], ids[3], ids[1200]]
    got = big.get("/api/v1/tracks/by-ids", params={"ids": [*pick, 999_999]}).json()
    assert [t["id"] for t in got] == pick  # given order, unknown ids left out
    assert big.get("/api/v1/tracks/by-ids", params={"ids": list(range(1, 202))}).status_code == 422


def test_filters(big):
    artist = big.get("/api/v1/artists", params={"limit": 1}).json()["items"][0]
    albums, total, _ = _walk(big, "/api/v1/albums", artist_id=artist["id"])
    assert total == artist["album_count"] == len(albums)
    assert all(a["artist_id"] == artist["id"] for a in albums)
    tracks, total, _ = _walk(big, "/api/v1/tracks", artist_id=artist["id"])
    assert total == artist["track_count"] == len(tracks)
    r = big.get("/api/v1/albums", params={"year_from": 1990, "year_to": 1999, "limit": 500}).json()
    assert r["items"] and all(1990 <= a["year"] <= 1999 for a in r["items"])


def test_album_detail_track_order(big):
    album = big.get("/api/v1/albums", params={"limit": 1}).json()["items"][0]
    detail = big.get(f"/api/v1/albums/{album['id']}").json()
    assert len(detail["tracks"]) == album["track_count"]
    order = [(t["disc_no"] or 0, t["track_no"] or 0) for t in detail["tracks"]]
    assert order == sorted(order)
    assert big.get("/api/v1/albums/999999").status_code == 404


def test_listing_requires_login(client):
    for path in ("/api/v1/tracks", "/api/v1/albums", "/api/v1/artists", "/api/v1/search?q=ab"):
        assert client.get(path).status_code == 401


# --- search ---------------------------------------------------------------------------------


@pytest.fixture
def small(library, admin_client):
    library.add("Bjork/Homogenic/01.flac", tags("Hunter", artist="Björk", album="Homogenic", albumartist="Björk"))
    library.add("Bjork/Homogenic/02.flac", tags("Jóga", artist="Björk", album="Homogenic", albumartist="Björk"))
    library.add(
        "ACDC/Highway/01.mp3",
        tags("Highway to Hell", artist="AC/DC", album="Highway to Hell"),
        picture=cover_bytes(),
    )
    library.scan()
    return admin_client


def test_search_prefix_and_diacritics(small):
    r = small.get("/api/v1/search", params={"q": "bjor"}).json()
    assert [a["name"] for a in r["artists"]] == ["Björk"]
    assert {t["title"] for t in r["tracks"]} == {"Hunter", "Jóga"}
    assert [a["title"] for a in r["albums"]] == ["Homogenic"]
    r = small.get("/api/v1/search", params={"q": "joga bj"}).json()
    assert [t["title"] for t in r["tracks"]] == ["Jóga"]
    r = small.get("/api/v1/search", params={"q": "ac dc high", "types": "track"}).json()
    assert [t["title"] for t in r["tracks"]] == ["Highway to Hell"]
    assert r["albums"] == [] and r["artists"] == []


def test_letter_index_matches_list_positions(small, library):
    library.add("X/1.mp3", tags("99 Luftballons", artist="Nena", album="99 Luftballons"))
    library.add("X/2.mp3", tags("Ärger", artist="The Beatles", album="Abbey Road", albumartist="The Beatles"))
    library.scan()
    for path, params in [
        ("/tracks", {}),
        ("/albums", {"sort": "title"}),
        ("/albums", {"sort": "artist"}),
        ("/artists", {"role": "all"}),
    ]:
        letters = small.get(f"/api/v1{path}/letters", params=params).json()
        items = small.get(f"/api/v1{path}", params={**params, "limit": 100}).json()["items"]
        key = "artist" if params.get("sort") == "artist" else "name" if path == "/artists" else "title"
        names = [i[key] for i in items]
        assert [entry["offset"] for entry in letters] == sorted(entry["offset"] for entry in letters)
        for entry in letters:
            first = names[entry["offset"]]
            if entry["letter"] != "#":
                # "The Beatles" sorts under B, "Ärger" under A
                assert first.removeprefix("The ")[0].upper().replace("Ä", "A") == entry["letter"], (path, entry)
    assert small.get("/api/v1/tracks/letters").json()[0] == {"letter": "#", "offset": 0}  # "99 Luftballons"
    assert small.get("/api/v1/albums/letters", params={"sort": "year"}).status_code == 422


@pytest.mark.parametrize("q", ["nwa", "n.w.a", "N.W.A.", "n w a", "acdc", "ac/dc", "ac dc", "AC-DC"])
def test_search_ignores_punctuation(small, library, q):
    library.add("NWA/Straight/01.mp3", tags("Straight Outta Compton", artist="N.W.A.", album="Straight Outta Compton"))
    library.scan()
    names = [a["name"] for a in small.get("/api/v1/search", params={"q": q, "types": "artist"}).json()["artists"]]
    assert names == (["AC/DC"] if "c" in q.lower() else ["N.W.A."])


def test_list_filter_keeps_sort_order(small, library):
    library.add("Bjork/Post/01.flac", tags("Army of Me", artist="Björk", album="Post", albumartist="Björk"))
    library.scan()
    tracks = small.get("/api/v1/tracks", params={"q": "bjor"}).json()
    assert [t["title"] for t in tracks["items"]] == ["Army of Me", "Hunter", "Jóga"]
    assert tracks["total"] == 3
    albums = small.get("/api/v1/albums", params={"q": "bjor", "sort": "title"}).json()
    assert [a["title"] for a in albums["items"]] == ["Homogenic", "Post"] and albums["total"] == 2
    artists = small.get("/api/v1/artists", params={"q": "ac", "role": "all"}).json()
    assert [a["name"] for a in artists["items"]] == ["AC/DC"]
    # The unfiltered count is cached separately from the filtered one.
    assert small.get("/api/v1/tracks").json()["total"] == 4
    letters = small.get("/api/v1/tracks/letters", params={"q": "bjor"}).json()
    assert letters == [{"letter": "A", "offset": 0}, {"letter": "H", "offset": 1}, {"letter": "J", "offset": 2}]
    # Too short to search for: no filter.
    assert small.get("/api/v1/tracks", params={"q": "b"}).json()["total"] == 4


@pytest.mark.parametrize("q", ['"', "a", "hun* OR x", "NEAR(a b)", "x" * 200, "-:^"])
def test_search_input_is_never_a_syntax_error(small, q):
    assert small.get("/api/v1/search", params={"q": q}).status_code == 200


def test_search_types_validation(small):
    assert small.get("/api/v1/search", params={"q": "ab", "types": "song"}).status_code == 400


def test_search_hides_missing_tracks(small, library):
    (library.root / "Bjork/Homogenic/02.flac").unlink()
    library.scan()
    r = small.get("/api/v1/search", params={"q": "joga"}).json()
    assert r["tracks"] == []


# --- covers & counts ------------------------------------------------------------------------


def test_cover_endpoint(small, app):
    track = small.get("/api/v1/search", params={"q": "highway", "types": "track"}).json()["tracks"][0]
    digest = track["cover"]
    assert digest
    r = small.get(f"/api/v1/covers/{digest}/256")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/webp"
    assert "immutable" in r.headers["cache-control"]
    assert r.content[:4] == b"RIFF"
    assert small.get(f"/api/v1/covers/{digest}/100").status_code == 404
    assert small.get("/api/v1/covers/../../etc/passwd/64").status_code == 404
    assert small.get(f"/api/v1/covers/{'0' * 32}/64").status_code == 404


def test_flag_endpoint(small):
    r = small.get("/api/v1/flags/de")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content.startswith(b"\x89PNG")
    assert "immutable" in r.headers["cache-control"]
    assert small.get("/api/v1/flags/uk").status_code == 200  # the lists' code for Britain
    for bad in ("xx", "DE", "deu", "..%2F..%2Fetc"):
        assert small.get(f"/api/v1/flags/{bad}").status_code == 404, bad


def test_total_count_follows_scans(small, library):
    assert small.get("/api/v1/tracks", params={"limit": 1}).json()["total"] == 3
    library.add("New/01.mp3", tags("Fresh"))
    library.scan()
    assert small.get("/api/v1/tracks", params={"limit": 1}).json()["total"] == 4


def test_track_detail(small):
    tid = small.get("/api/v1/search", params={"q": "hunter"}).json()["tracks"][0]["id"]
    d = small.get(f"/api/v1/tracks/{tid}").json()
    assert d["artists"] == [{"id": d["artist_id"], "name": "Björk"}]
    assert d["path"] == "Bjork/Homogenic/01.flac"
    assert d["codec"] == "flac"
    assert d["tag_status"] == "ok"


def test_admin_library_endpoints(small, library, settings):
    roots = small.get("/api/v1/admin/roots").json()
    assert len(roots) == 1 and roots[0]["status"] == "online"
    browse = small.get("/api/v1/admin/browse").json()
    assert browse["path"] == str(settings.music_dir.resolve())
    assert [f["name"] for f in browse["folders"]] == ["lib"]
    assert browse["folders"][0]["root_id"] == roots[0]["id"]
    assert small.get("/api/v1/admin/browse", params={"path": "/etc"}).status_code == 400
    (settings.music_dir / "other").mkdir()
    r = small.post("/api/v1/admin/roots", json={"path": str(settings.music_dir / "other")})
    assert r.status_code == 201
    job = small.post("/api/v1/admin/scan", json={}).json()
    assert job["status"] == "queued"
    again = small.post("/api/v1/admin/scan", json={}).json()
    assert again["id"] == job["id"]  # deduplicated while queued
    cancelled = small.post(f"/api/v1/admin/jobs/{job['id']}/cancel").json()
    assert cancelled["status"] == "cancelled"
    stats = small.get("/api/v1/admin/stats").json()
    assert stats["tracks"] == 3 and stats["albums"] == 2


def _plan(conn, stmt) -> str:
    compiled = stmt.compile(conn, compile_kwargs={"literal_binds": True})
    return " | ".join(r[3] for r in conn.exec_driver_sql(f"EXPLAIN QUERY PLAN {compiled}"))


@pytest.mark.parametrize(
    ("sorts", "base"),
    [
        ("TRACK_SORTS", "tracks"),
        ("ALBUM_SORTS", "albums"),
    ],
)
def test_list_queries_use_an_index_for_ordering(big, db, sorts, base):
    """Regression guard: a full sort (TEMP B-TREE) of 100k rows per page made offset jumps
    take >300 ms. Every list order must come straight from a (partial) index."""
    from sqlalchemy import select

    from audium.db.schema import albums, tracks
    from audium.services import library as lib

    table = {"tracks": tracks, "albums": albums}[base]
    condition = tracks.c.missing_since.is_(None) if base == "tracks" else albums.c.track_count > 0
    with db.read() as conn:
        for sort in getattr(lib, sorts).values():
            for desc in (False, True):
                order = [c.desc() if desc else c.asc() for c in sort.columns]
                stmt = select(table.c.id).where(condition).order_by(*order).limit(101).offset(500)
                plan = _plan(conn, stmt)
                assert "TEMP B-TREE" not in plan, (sort.name, desc, plan)
                assert "USING" in plan and "INDEX" in plan, (sort.name, desc, plan)


def test_artist_tracks_and_appears_on(library, admin_client):
    library.add(
        "Stones/01.mp3",
        tags("Paint It Black", artist="The Rolling Stones", album="Aftermath", albumartist="The Rolling Stones"),
    )
    library.add("Mix/01.mp3", tags("Satisfaction", artist="The Rolling Stones", album="Hits 1965", compilation="1"))
    library.add("Mix/02.mp3", tags("Help!", artist="The Beatles", album="Hits 1965", compilation="1"))
    library.add(
        "ACDC/01.mp3", tags("Rock Song", artist="AC/DC feat. The Rolling Stones", album="Rock", albumartist="AC/DC")
    )
    library.scan()
    c = admin_client
    stones = c.get("/api/v1/search", params={"q": "rolling stones", "types": "artist"}).json()["artists"][0]
    assert stones["name"] == "The Rolling Stones"
    titles = {t["title"] for t in c.get("/api/v1/tracks", params={"artist_id": stones["id"]}).json()["items"]}
    assert titles == {"Paint It Black", "Satisfaction", "Rock Song"}
    own = c.get("/api/v1/albums", params={"artist_id": stones["id"]}).json()
    assert [a["title"] for a in own["items"]] == ["Aftermath"]
    others = c.get("/api/v1/albums", params={"appears_on": stones["id"]}).json()
    assert sorted(a["title"] for a in others["items"]) == ["Hits 1965", "Rock"] and others["total"] == 2


def test_tracks_list_each_artist(library, admin_client):
    library.add("a/01.mp3", tags("Song (feat. Bushido)", artist="Sido", album="Album", albumartist="Sido"))
    library.scan()
    c = admin_client
    track = c.get("/api/v1/tracks").json()["items"][0]
    assert track["title"] == "Song" and track["artist"] == "Sido, Bushido"
    names = [a["name"] for a in track["artists"]]
    assert names == ["Sido", "Bushido"] and track["artists"][0]["id"] == track["artist_id"]
    assert c.get(f"/api/v1/tracks/{track['id']}").json()["artists"] == track["artists"]
    # The guest can be found, and on their page the track shows up
    assert c.get("/api/v1/search", params={"q": "bushido", "types": "track"}).json()["tracks"][0]["id"] == track["id"]
    guest = track["artists"][1]["id"]
    assert [t["id"] for t in c.get("/api/v1/tracks", params={"artist_id": guest}).json()["items"]] == [track["id"]]


def test_first_track_of_a_list(big):
    first = big.get("/api/v1/tracks", params={"sort": "title", "limit": 1}).json()["items"][0]
    assert big.get("/api/v1/tracks/first", params={"sort": "title"}).json()["id"] == first["id"]
    ids = big.get("/api/v1/tracks/ids", params={"sort": "title"}).json()
    picks = {big.get("/api/v1/tracks/first", params={"shuffle": 1}).json()["id"] for _ in range(8)}
    assert len(picks) > 1 and picks <= set(ids)
    assert big.get("/api/v1/tracks/first", params={"q": "zzzzzzzz"}).json() is None


def test_artist_tracks_do_not_walk_the_library(big, db):
    """The artist's tracks come from track_artists, not from a scan over the sort index."""
    artist = big.get("/api/v1/artists", params={"limit": 1}).json()["items"][0]
    ids = big.get("/api/v1/tracks/ids", params={"artist_id": artist["id"], "sort": "year"}).json()
    assert len(ids) == artist["track_count"]
    with db.read() as conn:
        plan = _plan(conn, lib._track_pool("year", None, artist["id"], None, None))
    assert "SEARCH tracks USING INTEGER PRIMARY KEY" in plan


def test_letters_stay_until_the_library_changes(small, app, db):
    calls = []
    original = lib.track_letters
    lib.track_letters = lambda *a: calls.append(a) or original(*a)
    try:
        first = small.get("/api/v1/tracks/letters").json()
        assert small.get("/api/v1/tracks/letters").json() == first
        assert len(calls) == 1
        with db.write() as conn:
            bump_library_generation(conn)
        assert small.get("/api/v1/tracks/letters").json() == first
        assert len(calls) == 2
    finally:
        lib.track_letters = original


def _stats(client) -> dict:
    res = client.get("/api/v1/admin/stats")
    assert res.status_code == 200, res.text
    return res.json()


def test_admin_stats_come_from_memory_until_the_library_changes(small, db):
    from sqlalchemy import event

    assert _stats(small)["tracks"] == 3
    statements: list[str] = []
    listener = lambda *a: statements.append(a[2])  # noqa: E731 - (conn, cursor, statement, ...)
    event.listen(db.engine, "before_cursor_execute", listener)
    try:
        assert _stats(small)["tracks"] == 3
    finally:
        event.remove(db.engine, "before_cursor_execute", listener)
    assert not [s for s in statements if "FROM tracks" in s], statements


def test_admin_stats_follow_scans_folders_and_purges(small, library, db):
    from sqlalchemy import update

    from audium.db.schema import tracks

    first = _stats(small)
    assert (first["tracks"], first["albums"], first["missing_tracks"]) == (3, 2, 0)

    library.add("New/01.mp3", tags("Fresh", artist="Newcomer", album="Debut"))
    library.scan()
    after_scan = _stats(small)
    assert (after_scan["tracks"], after_scan["albums"], after_scan["artists"]) == (4, 3, first["artists"] + 1)

    root_id = library.ensure_root()
    assert small.patch(f"/api/v1/admin/roots/{root_id}", json={"enabled": False}).status_code == 200
    disabled = _stats(small)
    assert (disabled["tracks"], disabled["missing_tracks"]) == (0, 4)
    assert small.patch(f"/api/v1/admin/roots/{root_id}", json={"enabled": True}).status_code == 200
    library.scan()
    assert _stats(small)["tracks"] == 4

    (library.root / "New/01.mp3").unlink()
    library.scan()
    gone = _stats(small)
    assert (gone["tracks"], gone["missing_tracks"]) == (3, 1)
    with db.write() as conn:  # past the grace period: the next complete scan removes it
        conn.execute(update(tracks).where(tracks.c.missing_since.is_not(None)).values(missing_since=1))
    library.scan()
    purged = _stats(small)
    assert (purged["tracks"], purged["missing_tracks"], purged["albums"]) == (3, 0, 2)


def test_admin_stats_are_stored_and_survive_a_restart_of_the_cache(small, db):
    """The totals sit in the database with the generation they were counted at."""
    from audium.db.state import get_state
    from audium.services import library_stats

    assert _stats(small)["tracks"] == 3
    with db.read() as conn:
        assert get_state(conn, "admin.stats")
    # A stored entry is used as it is: no counting, also in a new process.
    calls = []
    original = library_stats.count
    library_stats.count = lambda conn: calls.append(1) or original(conn)
    try:
        assert library_stats.current(db).tracks == 3
        assert calls == []
    finally:
        library_stats.count = original


def test_admin_stats_are_counted_again_for_a_broken_or_old_entry(small, db):
    from audium.db.state import bump_library_generation, set_state
    from audium.services import library_stats

    with db.write() as conn:
        set_state(conn, "admin.stats", "not json")
    assert library_stats.current(db).tracks == 3
    with db.write() as conn:
        bump_library_generation(conn)
    assert library_stats.current(db).albums == 2


def test_a_scan_counts_the_totals_for_the_next_visit(library, db):
    from audium.db.state import LIBRARY_GENERATION, get_state
    from audium.services import library_stats

    library.add("A/01.mp3", tags("One"))
    library.scan()
    library_stats.refresh(db)
    with db.read() as conn:
        generation = get_state(conn, LIBRARY_GENERATION)
        raw = get_state(conn, "admin.stats")
    assert raw and f'"generation": "{generation}"' in raw
    assert library_stats.current(db).tracks == 1
