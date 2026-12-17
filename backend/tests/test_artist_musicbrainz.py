"""Artist genres from MusicBrainz (services/artist_musicbrainz.py). HTTP is never real here: the
requests are replaced by functions that answer from a dict."""

import pytest
from sqlalchemy import func, insert, select, update

from audium.db.schema import (
    artist_genres,
    artist_musicbrainz,
    artist_similar_status,
    artists,
    auto_playlists,
    jobs,
)
from audium.jobs.worker import Worker
from audium.scanner import tasks as scan_tasks
from audium.services import artist_musicbrainz as mb
from audium.services.server_settings import update_server_settings
from audium.util import now_ms
from tests.conftest import USER_PW, create_user, login, tags

MBID = {
    "Alpha": "aaaaaaaa-1111-1111-1111-111111111111",
    "Beta": "bbbbbbbb-2222-2222-2222-222222222222",
    "Delta": "dddddddd-4444-4444-4444-444444444444",
    "Epsilon": "eeeeeeee-5555-5555-5555-555555555555",
}
DAY = 86_400_000


def artist_answer(mbid, genres):
    return {"id": mbid, "name": "x", "genres": [{"name": n, "count": c, "id": "g"} for n, c in genres]}


ANSWERS = {
    MBID["Alpha"]: artist_answer(
        MBID["Alpha"], [("indie rock", 12), ("post-punk", 5), ("shoegaze", 3), ("noise pop", 1), ("dream pop", 0)]
    ),
    MBID["Beta"]: artist_answer(MBID["Beta"], []),  # a niche artist: no genres, no error
    MBID["Delta"]: artist_answer(MBID["Delta"], [("jazz", 2)]),
}


class Net:
    """Stands in for musicbrainz.org: counts and records the requests."""

    def __init__(self):
        self.fetched: list[str] = []
        self.looked_up: list[str] = []
        self.failing: set[str] = set()
        self.found = {"Delta": MBID["Delta"]}  # Gamma is not found at all

    def fetch(self, mbid):
        self.fetched.append(mbid)
        if mbid in self.failing:
            raise OSError("HTTP 503")
        return mb.parse_artist(ANSWERS[mbid])

    def lookup(self, name):
        self.looked_up.append(name)
        return self.found.get(name)


@pytest.fixture
def net(monkeypatch):
    n = Net()
    monkeypatch.setattr(mb, "fetch_artist", n.fetch)
    monkeypatch.setattr(mb, "lookup_mbid", n.lookup)
    monkeypatch.setattr(mb, "PAUSE_S", 0)
    return n


@pytest.fixture
def lib(library, db, net):
    for artist in ("Alpha", "Beta", "Gamma", "Delta"):
        for i in range(2):
            library.add(f"{artist}/{i}.mp3", tags(f"{artist} {i}", artist=artist, genre="Rock", date="2000"))
    library.scan()
    with db.write() as conn:
        for name in ("Alpha", "Beta"):
            conn.execute(update(artists).where(artists.c.name == name).values(mb_artist_id=MBID[name]))
        update_server_settings(conn, {"musicbrainz_artists": "on"})
    return library


def ids(db):
    with db.read() as conn:
        return dict(conn.execute(select(artists.c.name, artists.c.id)).tuples().all())


def genres_of(db, artist_id):
    with db.read() as conn:
        rows = conn.execute(
            select(artist_genres.c.name, artist_genres.c.votes, artist_genres.c.slug)
            .where(artist_genres.c.artist_id == artist_id)
            .order_by(artist_genres.c.votes.desc(), artist_genres.c.name)
        ).all()
    return [tuple(r) for r in rows]


def status_of(db, artist_id):
    with db.read() as conn:
        r = conn.execute(select(artist_musicbrainz).where(artist_musicbrainz.c.artist_id == artist_id)).one()
    return r.status, r.mbid, r.version


def test_parse_artist_keeps_the_genres_with_their_votes():
    info = mb.parse_artist(ANSWERS[MBID["Alpha"]])
    assert info.genres == [("indie rock", 12), ("post-punk", 5), ("shoegaze", 3), ("noise pop", 1), ("dream pop", 1)]
    assert mb.parse_artist({"id": "x"}).genres == []
    odd = {"id": "x", "genres": [None, {"name": 3}, {"name": "  "}, {"name": "folk", "count": "many"}]}
    assert mb.parse_artist(odd).genres == [("folk", 1)]
    for bad in (None, [], {"error": "Not Found"}):
        with pytest.raises(ValueError):
            mb.parse_artist(bad)


def test_the_request_is_one_artist_lookup_with_genres_and_url_relations(monkeypatch):
    seen = []

    def get_json(url, params):
        seen.append((url, params))
        return ANSWERS[MBID["Beta"]]

    monkeypatch.setattr(mb, "get_json", get_json)
    assert mb.fetch_artist(MBID["Beta"]).genres == []
    # urlencode turns the space into "+": inc=genres+url-rels
    assert seen == [(f"https://musicbrainz.org/ws/2/artist/{MBID['Beta']}", {"inc": "genres url-rels", "fmt": "json"})]


def test_names_for_showing_and_for_linking():
    assert mb.display_name("melodic death metal") == "Melodic Death Metal"
    assert mb.display_name("post-punk") == "Post-Punk"
    assert mb.link_slug("indie rock") == "indie"  # audium's genre "Indie"
    assert mb.link_slug("melodic death metal") == "melodicdeathmetal"  # audium has no alias: its own name


def test_genres_found_none_unknown_and_failed(lib, db, net):
    net.failing = {MBID["Beta"]}
    stats = mb.run_batch(db)
    a = ids(db)
    assert stats == {"artists": 4, "genres": 5 + 1, "no_mbid": 1, "errors": 1, "left": 0}
    # Alpha: most voted first, shown in capitals; the one without votes counts once
    assert genres_of(db, a["Alpha"]) == [
        ("Indie Rock", 12, "indie"),
        ("Post-Punk", 5, "postpunk"),
        ("Shoegaze", 3, "shoegaze"),
        ("Dream Pop", 1, "dreampop"),
        ("Noise Pop", 1, "noisepop"),
    ]
    assert status_of(db, a["Alpha"]) == ("ok", MBID["Alpha"], mb.FIELDS_VERSION)
    # Gamma has no id and no sure match: nothing guessed. Delta's id was looked up by name.
    assert status_of(db, a["Gamma"]) == ("no_mbid", None, mb.FIELDS_VERSION)
    assert genres_of(db, a["Gamma"]) == []
    assert status_of(db, a["Delta"])[:2] == ("ok", MBID["Delta"])
    assert genres_of(db, a["Delta"]) == [("Jazz", 2, "jazz")]
    assert sorted(net.looked_up) == ["Delta", "Gamma"]  # artists with an id in the tags are not looked up
    assert status_of(db, a["Beta"])[0] == "error"

    # Beta is only answered after the retry time, and then has no genres but no error either.
    net.failing.clear()
    with db.read() as conn:
        assert mb.pending(conn, 10) == []
        assert [r[0] for r in mb.pending(conn, 10, now_ms() + 2 * DAY)] == [a["Beta"]]
    with db.write() as conn:
        conn.execute(update(artist_musicbrainz).values(fetched_at=now_ms() - 2 * DAY))
    assert mb.run_batch(db)["errors"] == 0
    assert status_of(db, a["Beta"])[0] == "ok" and genres_of(db, a["Beta"]) == []


def test_answers_are_not_asked_for_again_until_they_are_old(lib, db, net):
    mb.run_batch(db)
    asked = list(net.fetched)
    looked = list(net.looked_up)
    assert mb.run_batch(db)["artists"] == 0 and net.fetched == asked and net.looked_up == looked
    with db.read() as conn:
        assert mb.count_pending(conn) == 0
        assert mb.pending(conn, 10, now_ms() + 89 * DAY) == []
        due = mb.pending(conn, 10, now_ms() + 91 * DAY)
    assert len(due) == 4
    # The id found by name is kept: a refresh does not look the name up again.
    assert {name: mbid for _id, name, mbid in due}["Delta"] == MBID["Delta"]


def test_an_error_keeps_the_last_good_answer(lib, db, net):
    mb.run_batch(db)
    a = ids(db)
    with db.write() as conn:
        mb.refresh_all(conn)
    net.failing = {MBID["Alpha"]}
    stats = mb.run_batch(db)
    assert stats["errors"] == 1
    assert status_of(db, a["Alpha"])[0] == "error"
    assert len(genres_of(db, a["Alpha"])) == 5


def test_a_new_field_asks_the_artists_again(lib, db, net, monkeypatch):
    mb.run_batch(db)
    monkeypatch.setattr(mb, "FIELDS_VERSION", mb.FIELDS_VERSION + 1)
    with db.read() as conn:
        assert mb.count_pending(conn) == 4
    net.fetched.clear()
    mb.run_batch(db)
    assert sorted(net.fetched) == sorted([MBID["Alpha"], MBID["Beta"], MBID["Delta"]])  # Gamma has none to ask
    with db.read() as conn:
        assert mb.count_pending(conn) == 0


def test_the_id_from_similar_artists_is_used_before_looking_up_the_name(lib, db, net):
    a = ids(db)
    with db.write() as conn:
        conn.execute(
            insert(artist_similar_status).values(
                artist_id=a["Gamma"], mbid=MBID["Epsilon"], status="ok", fetched_at=now_ms()
            )
        )
    ANSWERS[MBID["Epsilon"]] = artist_answer(MBID["Epsilon"], [("folk", 4)])
    try:
        mb.run_batch(db)
    finally:
        del ANSWERS[MBID["Epsilon"]]
    assert "Gamma" not in net.looked_up
    assert genres_of(db, a["Gamma"]) == [("Folk", 4, "folk")]


def test_artist_page_shows_the_top_three_and_links_the_genres_audium_has(lib, db, net, admin_client):
    mb.run_batch(db)
    a = ids(db)
    now = now_ms()

    def page(key, status="published", access="all"):
        with db.write() as conn:
            conn.execute(
                insert(auto_playlists).values(
                    key=key, generator="tag", name=key, status=status, access=access, created_at=now, updated_at=now
                )
            )
            return conn.execute(select(auto_playlists.c.id).where(auto_playlists.c.key == key)).scalar_one()

    indie = page("genre:indie")
    page("genre:postpunk", status="suggested")  # not published: no page to go to
    # shoegaze exists, but not for everyone
    page("genre:shoegaze", access="restricted")
    artist = admin_client.get(f"/api/v1/artists/{a['Alpha']}").json()
    assert artist["genres"] == [
        {"name": "Indie Rock", "votes": 12, "auto_id": indie},
        {"name": "Post-Punk", "votes": 5, "auto_id": None},
        {"name": "Shoegaze", "votes": 3, "auto_id": None},
    ]
    for name in ("Beta", "Gamma"):  # no genres: an empty list, not an error
        assert admin_client.get(f"/api/v1/artists/{a[name]}").json()["genres"] == []
    assert "genres" not in admin_client.get("/api/v1/artists").json()["items"][0]


def test_the_connection_is_off_by_default_and_only_the_admin_switches_it(db, admin_client, make_client):
    assert admin_client.get("/api/v1/admin/settings").json()["musicbrainz_artists"] == "off"
    with db.read() as conn:
        assert not mb.enabled(conn)
    create_user(db, "bob", USER_PW)
    bob = make_client()
    login(bob, "bob", USER_PW)
    assert bob.patch("/api/v1/admin/settings", json={"musicbrainz_artists": "on"}).status_code == 403
    assert admin_client.patch("/api/v1/admin/settings", json={"musicbrainz_artists": "maybe"}).status_code == 422
    r = admin_client.patch("/api/v1/admin/settings", json={"musicbrainz_artists": "on"})
    assert r.json()["musicbrainz_artists"] == "on"
    with db.read() as conn:
        assert mb.enabled(conn)
        # switching on starts the job at once
        assert conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == mb.JOB_TYPE)).scalar_one() == 1
    # off again, and nothing is asked for any more (see the job test below)
    admin_client.patch("/api/v1/admin/settings", json={"musicbrainz_artists": "off"})
    with db.read() as conn:
        assert not mb.enabled(conn)


def test_nothing_is_asked_while_the_connection_is_off(lib, db, net, settings):
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "off"})
        mb.enqueue(conn)
    worker = Worker(db, "scan", scan_tasks.make_handlers(db, settings))
    assert worker.run_one()
    assert net.fetched == [] and net.looked_up == []
    with db.read() as conn:
        assert conn.execute(select(func.count()).select_from(artist_musicbrainz)).scalar_one() == 0


def test_the_job_asks_in_batches_and_enqueues_itself_until_done(lib, db, net, settings, monkeypatch):
    # the job calls run_batch with its own default; ask for three artists at a time instead
    monkeypatch.setattr(mb, "run_batch", lambda db_, _orig=mb.run_batch: _orig(db_, batch=3))
    worker = Worker(db, "scan", scan_tasks.make_handlers(db, settings))
    with db.write() as conn:
        mb.enqueue(conn)
    assert worker.run_one()
    with db.read() as conn:
        assert mb.count_pending(conn) == 1
        left = conn.execute(
            select(func.count()).select_from(jobs).where(jobs.c.type == mb.JOB_TYPE, jobs.c.status == "queued")
        ).scalar_one()
    assert left == 1  # the next batch is queued


def test_the_scheduler_queues_new_artists_only_while_on(lib, db, settings):
    scheduler = scan_tasks.ScanScheduler(db, settings)

    def queued():
        with db.read() as conn:
            return conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == mb.JOB_TYPE)).scalar_one()

    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "off"})
    scheduler._periodic()
    assert queued() == 0
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "on"})
    scheduler._periodic()
    assert queued() == 1
    scheduler._periodic()  # one at a time
    assert queued() == 1


def test_settings_page_counts(lib, db, net, admin_client):
    before = admin_client.get("/api/v1/admin/interfaces").json()
    assert (before["musicbrainz_artists_known"], before["musicbrainz_artists_pending"]) == (0, 4)
    mb.run_batch(db)
    after = admin_client.get("/api/v1/admin/interfaces").json()
    assert after["musicbrainz_artists_known"] == 3  # Gamma has no id: not counted
    assert after["musicbrainz_artists_with_genres"] == 2  # Alpha and Delta
    assert after["musicbrainz_artists_pending"] == 0
    admin_client.patch("/api/v1/admin/settings", json={"musicbrainz_artists": "off"})
    assert admin_client.get("/api/v1/admin/interfaces").json()["musicbrainz_artists_pending"] == 0
