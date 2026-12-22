"""Popularity of tracks from ListenBrainz (services/track_popularity.py). HTTP is never real: the
requests are replaced by functions."""

import json

import pytest
from sqlalchemy import delete, func, select, update

from audium.analysis import sources
from audium.db.schema import artists, jobs, track_popularity, tracks
from audium.jobs.worker import Worker
from audium.scanner import tasks as scan_tasks
from audium.services import track_popularity as pop
from audium.util import now_ms
from tests.conftest import tags

AMBID = "aaaaaaaa-1111-1111-1111-111111111111"
DAY = 86_400_000


def rec(n: int) -> str:
    return f"11111111-0000-0000-0000-00000000000{n}"


@pytest.fixture
def lib(library, db):
    # Alpha: "Hit" and "Deep Cut (Live)" with recording ids (hit unknown to ListenBrainz: null counts is
    # tested via the answer), "Song" and "Other" without; Beta has no ids at all.
    for artist, titles in (("Alpha", ["Hit", "Deep Cut", "Song", "Other"]), ("Beta", ["Lonely"])):
        for i, title in enumerate(titles):
            library.add(f"{artist}/{i}.mp3", tags(title, artist=artist, album=artist, track=i + 1))
    library.scan()
    with db.write() as conn:
        conn.execute(update(artists).where(artists.c.name == "Alpha").values(mb_artist_id=AMBID))
        conn.execute(update(tracks).where(tracks.c.title == "Hit").values(mb_recording_id=rec(1)))
        conn.execute(update(tracks).where(tracks.c.title == "Deep Cut").values(mb_recording_id=rec(2)))
    return library


def on(db):
    with db.write() as conn:
        sources.save(conn, {"artists": {"on": True}})


def rows(db):
    with db.read() as conn:
        return {
            r.title: r
            for r in conn.execute(
                select(
                    tracks.c.title,
                    track_popularity.c.status,
                    track_popularity.c.listen_count,
                    track_popularity.c.source,
                ).select_from(tracks.join(track_popularity, track_popularity.c.track_id == tracks.c.id))
            )
        }


def test_parse_recordings_and_top():
    data = [
        {"recording_mbid": rec(1).upper(), "total_listen_count": 10, "total_user_count": 4},
        {"recording_mbid": rec(2), "total_listen_count": None, "total_user_count": None},
        "odd",
        {"total_listen_count": 1},
    ]
    assert pop.parse_recordings(data) == {rec(1): (10, 4)}
    with pytest.raises(ValueError):
        pop.parse_recordings({"x": 1})
    top = [{"recording_name": "A", "total_listen_count": 5, "total_user_count": 2}, {"recording_name": 3}, 7]
    assert pop.parse_top(top) == [("A", 5, 2)]
    with pytest.raises(ValueError):
        pop.parse_top(None)


def test_fetchers_send_ids_only(monkeypatch):
    seen = []

    class Resp:
        def __init__(self, body):
            self.body = body

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps(self.body).encode()

    def fake(req, timeout):
        seen.append((req.full_url, req.data))
        return Resp([])

    monkeypatch.setattr(pop.urllib.request, "urlopen", fake)
    assert pop.fetch_recordings([rec(1)]) == {}
    assert pop.fetch_top(AMBID) == []
    assert seen[0] == (
        "https://api.listenbrainz.org/1/popularity/recording",
        json.dumps({"recording_mbids": [rec(1)]}).encode(),
    )
    assert seen[1] == (f"https://api.listenbrainz.org/1/popularity/top-recordings-for-artist/{AMBID}", None)


def test_match_by_recording_id_then_by_artist_title(lib, db):
    on(db)
    asked_rec, asked_artist = [], []

    def fetch_rec(mbids):
        asked_rec.append(mbids)
        return {rec(1): (1000, 50)}  # the second id is unknown to ListenBrainz

    def fetch_artist(mbid):
        asked_artist.append(mbid)
        return [("Song (Remastered 2011)", 300, 20), ("Song", 200, 15), ("Not In Library", 9, 1)]

    first = pop.run_batch(db, fetch_rec, fetch_artist, pause=lambda s: None)
    assert asked_rec == [sorted([rec(1), rec(2)])] and not asked_artist
    assert (first["tracks"], first["matched"], first["left"]) == (2, 1, 3)
    second = pop.run_batch(db, fetch_rec, fetch_artist, pause=lambda s: None)
    assert asked_artist == [AMBID]  # Beta has no MusicBrainz id: never asked, no name sent
    assert (second["tracks"], second["matched"], second["left"]) == (3, 1, 0)
    got = {t: (r.status, r.listen_count, r.source) for t, r in rows(db).items()}
    assert got == {
        "Hit": ("ok", 1000, "recording"),
        "Deep Cut": ("none", None, None),
        "Song": ("ok", 300, "artist"),  # the better of the matching titles
        "Other": ("none", None, None),  # not guessed
        "Lonely": ("none", None, None),
    }
    assert pop.run_batch(db, fetch_rec, fetch_artist)["tracks"] == 0  # nothing due


def test_a_failed_request_is_retried_tomorrow_and_keeps_old_counts(lib, db):
    on(db)

    def boom(_):
        raise OSError("down")

    out = pop.run_batch(db, boom, boom, pause=lambda s: None)
    assert out["errors"] == 1 and out["left"] == 3  # only the two with ids are marked
    assert {r.status for r in rows(db).values()} == {"error"}
    with db.write() as conn:  # an older answer is not wiped by a failure
        conn.execute(update(track_popularity).values(listen_count=7, status="ok", fetched_at=now_ms() - 31 * DAY))
    pop.run_batch(db, boom, boom)
    assert {(r.status, r.listen_count) for r in rows(db).values()} == {("error", 7)}
    with db.read() as conn:
        assert pop.count_pending(conn) == 3  # the error is not due before a day passes
    with db.write() as conn:
        conn.execute(update(track_popularity).values(fetched_at=now_ms() - 2 * DAY))
    with db.read() as conn:
        assert pop.count_pending(conn) == 5


def test_artist_request_failure_marks_its_tracks(lib, db):
    on(db)
    pop.run_batch(db, lambda ids: {}, lambda m: [])
    out = pop.run_batch(db, lambda ids: {}, lambda m: 1 / 0, pause=lambda s: None)
    assert out["errors"] == 1
    assert rows(db)["Song"].status == "error" and rows(db)["Lonely"].status == "none"


def test_an_unusable_recording_id_gets_no_value(lib, db):
    on(db)
    with db.write() as conn:
        conn.execute(update(tracks).where(tracks.c.title == "Hit").values(mb_recording_id="not an id"))
    asked = []
    pop.run_batch(db, lambda ids: asked.append(ids) or {}, lambda m: [])
    assert asked == [[rec(2)]] and rows(db)["Hit"].status == "none"


def test_scores_and_percent(lib, db):
    on(db)
    pop.run_batch(db, lambda ids: {rec(1): (5_000_000, 90), rec(2): (50_000, 9)}, lambda m: [])
    with db.read() as conn:
        ids = {t: i for i, t in conn.execute(select(tracks.c.id, tracks.c.title)).tuples()}
        got = pop.for_tracks(conn, list(ids.values()))
        assert pop.known_percent(conn) == 40  # 2 of 5
        assert pop.for_tracks(conn, []) == {}
    assert set(got) == {ids["Hit"], ids["Deep Cut"]}
    hit, cut = got[ids["Hit"]], got[ids["Deep Cut"]]
    assert (hit.score, hit.relative, hit.listeners) == (100, 100, 90)
    assert 0 < cut.score < 100 and cut.relative == pop._scale(50_000, 5_000_000)
    assert pop.score(0) == 0 and pop.score(10**9) == 100


def test_known_percent_of_an_empty_library(db):
    with db.read() as conn:
        assert pop.known_percent(conn) == 0


def run_job(db, settings):
    return Worker(db, "scan", scan_tasks.make_handlers(db, settings)).run_one()


def only_popularity_jobs(db):
    """The scheduler also queues a scan and the similar artists; those must not run (no network)."""
    with db.write() as conn:
        conn.execute(delete(jobs).where(jobs.c.type != pop.JOB_TYPE))


def queued(db):
    with db.read() as conn:
        return conn.execute(
            select(func.count()).select_from(jobs).where(jobs.c.type == pop.JOB_TYPE, jobs.c.status == "queued")
        ).scalar_one()


def test_nothing_is_asked_while_the_switch_is_off(lib, db, settings, monkeypatch):
    monkeypatch.setattr(pop, "fetch_recordings", lambda ids: pytest.fail("asked while off"))
    monkeypatch.setattr(pop, "fetch_top", lambda mbid: pytest.fail("asked while off"))
    with db.write() as conn:
        pop.enqueue(conn)
    assert run_job(db, settings)
    scan_tasks.ScanScheduler(db, settings)._periodic()
    assert queued(db) == 0 and rows(db) == {}


def test_the_job_follows_up_until_done_and_the_scheduler_queues_one_at_a_time(lib, db, settings, monkeypatch):
    asked = []
    monkeypatch.setattr(pop, "fetch_recordings", lambda ids: asked.append(ids) or {rec(1): (10, 2)})
    monkeypatch.setattr(pop, "fetch_top", lambda mbid: [])
    on(db)
    scheduler = scan_tasks.ScanScheduler(db, settings)
    scheduler._periodic()
    scheduler._periodic()
    only_popularity_jobs(db)
    assert queued(db) == 1
    assert run_job(db, settings)
    assert queued(db) == 1  # tracks without an id are left: the next step is queued
    for _ in range(1):  # the artists' tracks, Alpha and Beta together
        with db.write() as conn:
            conn.execute(update(jobs).values(run_after=0))
        only_popularity_jobs(db)
        assert run_job(db, settings)
    assert queued(db) == 0 and len(asked) == 1
    with db.read() as conn:
        assert pop.count_pending(conn) == 0


def test_the_settings_page_shows_how_many_tracks_have_a_value(lib, db, admin_client):
    before = admin_client.get("/api/v1/admin/radio/sources").json()
    assert (before["popularity_known_percent"], before["popularity_pending"]) == (0, 0)  # off: nothing pending
    on_resp = admin_client.patch("/api/v1/admin/radio/sources", json={"artists": {"on": True}}).json()
    assert on_resp["popularity_pending"] == 5
    assert queued(db) == 1  # switching it on starts the first run
    pop.run_batch(db, lambda ids: {rec(1): (10, 2), rec(2): (20, 3)}, lambda m: [])
    after = admin_client.get("/api/v1/admin/radio/sources").json()
    assert (after["popularity_known_percent"], after["popularity_pending"]) == (40, 3)
