"""Popularity of tracks from ListenBrainz (services/track_popularity.py). HTTP is never real: the
requests are replaced by functions."""

import json
import urllib.error

import pytest
from sqlalchemy import delete, func, select, update

from audium.analysis import sources
from audium.db.schema import artists, jobs, play_history, track_popularity, tracks, users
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
    # Alpha: "Hit" and "Deep Cut" have a recording id, "Song" and "Other" have none; Beta has no ids at all.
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
        return [("Song (Live)", 900, 90), ("Song", 200, 15), ("Not In Library", 9, 1)]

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
        "Song": ("ok", 200, "artist"),  # the studio recording, not the more played live one
        "Other": ("none", None, None),  # not guessed
        "Lonely": ("none", None, None),
    }
    assert pop.run_batch(db, fetch_rec, fetch_artist)["tracks"] == 0  # nothing due


@pytest.mark.parametrize(
    ("title", "top", "expected"),
    [
        ("Song", [("Song (Remastered 2011)", 300, 20), ("Song", 200, 15)], (200, 15)),  # the exact title first
        ("Song", [("Song (Remastered 2011)", 300, 20)], (300, 20)),  # a remaster is the same recording
        ("Song - 2011 Remaster", [("Song", 10, 1)], (10, 1)),
        ("Song (feat. Guest)", [("Song", 10, 1)], (10, 1)),
        ("Sóng!", [("song", 10, 1)], (10, 1)),  # case, accents and punctuation do not matter
        ("Song", [("Song (Live)", 900, 9)], None),  # a live recording is another one
        ("Song", [("Song - Remix", 900, 9), ("Song (Acoustic)", 800, 8)], None),
        ("Song (Live)", [("Song", 900, 9)], None),  # the studio recording is not the live one either
        ("Song - Remix", [("Song", 900, 9)], None),
        ("Song (Live)", [("Song - Live", 50, 5), ("Song", 900, 9)], (50, 5)),  # the same addition matches
        ("Unknown", [("Song", 900, 9)], None),
    ],
)
def test_title_matching_never_gives_a_live_or_remix_the_studio_counts(title, top, expected):
    assert pop._match(title, top) == expected


def http_error(code, retry_after=None):
    headers = {"Retry-After": retry_after} if retry_after else {}
    return urllib.error.HTTPError("https://x", code, "x", headers, None)


def test_a_failed_request_ends_the_run_and_marks_nothing(lib, db):
    on(db)

    def boom(_):
        raise OSError("down")

    out = pop.run_batch(db, boom, boom, pause=lambda s: None)
    assert (out["errors"], out["tracks"], out["left"]) == (1, 0, 5)
    assert out["retry_after_s"] == pop.PAUSE_AFTER_ERROR_S
    assert rows(db) == {}  # the tracks stay due, nothing is marked as an error
    with db.write() as conn:  # an older answer is not wiped by a failure
        conn.execute(
            track_popularity.insert().values(
                track_id=1,
                listen_count=7,
                user_count=1,
                status="ok",
                source="recording",
                fetched_at=now_ms() - 31 * DAY,
            )
        )
    assert pop.run_batch(db, boom, boom)["errors"] == 1
    assert {(r.status, r.listen_count) for r in rows(db).values()} == {("ok", 7)}


@pytest.mark.parametrize(
    ("error", "seconds"),
    [
        (http_error(429, "120"), 120),
        (http_error(429, "5"), pop.MIN_PAUSE_S),
        (http_error(503, "999999"), pop.MAX_PAUSE_S),
        (http_error(429, "tomorrow"), pop.PAUSE_AFTER_ERROR_S),
        (http_error(429), pop.PAUSE_AFTER_ERROR_S),
        (http_error(500, "30"), pop.MIN_PAUSE_S),
        (OSError("down"), pop.PAUSE_AFTER_ERROR_S),
    ],
)
def test_the_pause_after_an_error_follows_retry_after(error, seconds):
    assert pop._retry_after_s(error) == seconds


def test_a_failure_at_an_artist_leaves_the_following_artists_untouched(lib, db):
    on(db)
    pop.run_batch(db, lambda ids: {}, lambda m: [])  # the tracks with ids
    bmbid = "bbbbbbbb-2222-2222-2222-222222222222"
    with db.write() as conn:
        conn.execute(update(artists).where(artists.c.name == "Beta").values(mb_artist_id=bmbid))

    def fetch(mbid):
        if mbid == bmbid:
            raise http_error(429, "90")
        return [("Song", 5, 1)]

    out = pop.run_batch(db, lambda ids: {}, fetch, pause=lambda s: None)
    assert (out["errors"], out["retry_after_s"], out["left"]) == (1, 90, 1)
    got = rows(db)
    assert got["Song"].listen_count == 5 and "Lonely" not in got  # Beta's track is still to ask


def test_an_id_that_listenbrainz_rejects_is_not_asked_again(lib, db):
    on(db)

    def reject(_):
        raise http_error(400)

    out = pop.run_batch(db, reject, reject, pause=lambda s: None)
    assert (out["errors"], out["retry_after_s"], out["tracks"]) == (0, 0, 2)
    assert {r.status for r in rows(db).values()} == {"none"}
    out = pop.run_batch(db, reject, reject, pause=lambda s: None)
    assert (out["errors"], out["tracks"], out["left"]) == (0, 3, 0)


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
    with db.write() as conn:
        conn.execute(update(jobs).values(run_after=0))
    only_popularity_jobs(db)
    assert run_job(db, settings)  # the tracks of Alpha and Beta together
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


def test_after_a_failed_request_the_next_step_waits_long(lib, db, settings, monkeypatch):
    def boom(ids):
        raise http_error(429, "300")

    monkeypatch.setattr(pop, "fetch_recordings", boom)
    on(db)
    with db.write() as conn:
        pop.enqueue(conn)
    only_popularity_jobs(db)
    before = now_ms()
    assert run_job(db, settings)
    with db.read() as conn:
        waiting = (
            conn.execute(select(jobs.c.run_after).where(jobs.c.type == pop.JOB_TYPE, jobs.c.status == "queued"))
            .scalars()
            .all()
        )
    assert len(waiting) == 1 and waiting[0] >= before + 300_000
    assert rows(db) == {}


def alpha_id(db) -> int:
    with db.read() as conn:
        return conn.execute(select(artists.c.id).where(artists.c.name == "Alpha")).scalar_one()


def play(db, title: str, times: int = 1) -> None:
    """`times` plays of the track by the first user (the admin of admin_client)."""
    with db.write() as conn:
        user = conn.execute(select(users.c.id)).scalars().first()
        track = conn.execute(select(tracks.c.id).where(tracks.c.title == title)).scalar_one()
        conn.execute(
            play_history.insert(),
            [{"user_id": user, "track_id": track, "played_at": now_ms() - n, "played_ms": 0} for n in range(times)],
        )


def top_titles(client, db, **params) -> list[str]:
    return [t["title"] for t in client.get(f"/api/v1/artists/{alpha_id(db)}/top-tracks", params=params).json()]


def test_top_tracks_are_the_most_played_at_listenbrainz_then_filled_up_with_server_plays(lib, db, admin_client):
    on(db)
    pop.run_batch(db, lambda ids: {rec(1): (5_000_000, 90), rec(2): (50_000, 9)}, lambda m: [])
    # Two ListenBrainz hits alone are too few for a section
    assert top_titles(admin_client, db) == []
    play(db, "Other", 3)
    play(db, "Song", 1)
    play(db, "Hit", 9)  # already in the list: comes once, at its ListenBrainz place
    assert top_titles(admin_client, db) == ["Hit", "Deep Cut", "Other", "Song"]
    assert top_titles(admin_client, db, limit=3) == ["Hit", "Deep Cut", "Other"]
    assert top_titles(admin_client, db, limit=1) == []  # a limit below 3 leaves no list


def test_without_listenbrainz_hits_the_list_is_only_server_plays(lib, db, admin_client):
    on(db)
    play(db, "Song", 2)
    play(db, "Other", 5)
    assert top_titles(admin_client, db) == []  # two titles: no section
    play(db, "Deep Cut", 1)
    assert top_titles(admin_client, db) == ["Other", "Song", "Deep Cut"]  # most played first


def test_without_the_permission_listenbrainz_is_not_used(lib, db, admin_client):
    on(db)
    pop.run_batch(db, lambda ids: {rec(1): (5_000_000, 90), rec(2): (50_000, 9)}, lambda m: [])
    with db.write() as conn:
        sources.save(conn, {"artists": {"on": False}})
    play(db, "Other", 2)
    play(db, "Song", 1)
    assert top_titles(admin_client, db) == []  # the values are still stored, but not shown
    play(db, "Deep Cut", 1)
    assert top_titles(admin_client, db) == ["Other", "Deep Cut", "Song"]  # equal plays: the older track first


def test_an_artist_without_values_or_plays_has_no_top_tracks(lib, db, admin_client):
    assert top_titles(admin_client, db) == []
    assert admin_client.get("/api/v1/artists/99999/top-tracks").json() == []


def test_a_song_on_several_releases_comes_once_and_missing_tracks_are_left_out(lib, db, admin_client):
    lib.add("Alpha/best-of.mp3", tags("Hit (Remastered)", artist="Alpha", album="Best of", track=1))
    lib.scan()
    with db.write() as conn:
        conn.execute(update(tracks).where(tracks.c.title == "Hit (Remastered)").values(mb_recording_id=rec(3)))
    on(db)
    pop.run_batch(db, lambda ids: {rec(1): (5_000_000, 90), rec(2): (50_000, 9), rec(3): (4_000_000, 80)}, lambda m: [])
    play(db, "Other", 1)
    play(db, "Hit", 4)  # the same copy again from the server's plays
    assert top_titles(admin_client, db) == ["Hit", "Deep Cut", "Other"]
    with db.write() as conn:
        conn.execute(update(tracks).where(tracks.c.title == "Hit").values(missing_since=now_ms()))
    assert top_titles(admin_client, db) == ["Hit (Remastered)", "Deep Cut", "Other"]
