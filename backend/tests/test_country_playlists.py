"""The playlists "Musik aus <Land>" (analysis/autoplaylists.py) and the country from ListenBrainz
(services/artist_country_lb.py). HTTP is never real: the request is replaced by a function."""

import json

import pytest
from sqlalchemy import func, insert, select, update

from audium.analysis import autoplaylists
from audium.db.schema import (
    artist_musicbrainz,
    artists,
    auto_playlist_items,
    auto_playlists,
    jobs,
    track_artists,
    tracks,
)
from audium.jobs.worker import Worker
from audium.scanner import tasks as scan_tasks
from audium.services import artist_country_lb as lb
from audium.services import artist_musicbrainz as mb
from audium.services import countries
from audium.services.server_settings import update_server_settings
from audium.util import now_ms
from tests.conftest import USER_PW, create_user, login, tags

DAY = 86_400_000
MBID = {
    "Alpha": "aaaaaaaa-1111-1111-1111-111111111111",
    "Beta": "bbbbbbbb-2222-2222-2222-222222222222",
    "Gamma": "cccccccc-3333-3333-3333-333333333333",
}


@pytest.fixture(autouse=True)
def small_countries(monkeypatch):
    monkeypatch.setattr(autoplaylists, "MIN_COUNTRY_TRACKS", 4)


@pytest.fixture
def lib(library, db):
    # Alpha and Beta: three tracks each, Gamma: two (and one he is a guest on, see guest below)
    for artist, n in (("Alpha", 3), ("Beta", 3), ("Gamma", 2)):
        for i in range(n):
            library.add(f"{artist}/{i}.mp3", tags(f"{artist} {i}", artist=artist, album=artist))
    library.scan()
    return library


def ids(db):
    with db.read() as conn:
        return dict(conn.execute(select(artists.c.name, artists.c.id)).tuples().all())


def set_country(db, name, code, source="musicbrainz"):
    with db.write() as conn:
        conn.execute(update(artists).where(artists.c.name == name).values(country=code, country_source=source))


def generate(db):
    with db.write() as conn:
        autoplaylists.generate(conn)


def country_lists(db):
    with db.read() as conn:
        return {
            r.key: r for r in conn.execute(select(auto_playlists).where(auto_playlists.c.key.like("country:%"))).all()
        }


def titles(db, key):
    with db.read() as conn:
        pid = conn.execute(select(auto_playlists.c.id).where(auto_playlists.c.key == key)).scalar_one()
        return sorted(
            conn.execute(
                select(tracks.c.title)
                .join(auto_playlist_items, auto_playlist_items.c.track_id == tracks.c.id)
                .where(auto_playlist_items.c.auto_playlist_id == pid)
            ).scalars()
        )


# --- the playlists -------------------------------------------------------------------------------


def test_a_country_with_enough_tracks_gets_a_published_playlist_in_both_languages(lib, db):
    set_country(db, "Alpha", "SE")
    set_country(db, "Beta", "SE", "manual")
    set_country(db, "Gamma", "DE")  # two tracks: below the minimum
    generate(db)
    found = country_lists(db)
    assert list(found) == ["country:se"]
    row = found["country:se"]
    assert (row.generator, row.status, row.access, row.track_count) == ("country", "published", "all", 6)
    assert (row.name, row.name_en) == ("Musik aus Schweden", "Music from Sweden")
    assert row.description == "Titel von Künstlern aus Schweden, in deiner Bibliothek."
    assert titles(db, "country:se") == sorted(f"{a} {i}" for a in ("Alpha", "Beta") for i in range(3))


def test_only_main_artists_count_not_guests(lib, db):
    set_country(db, "Alpha", "SE")
    set_country(db, "Beta", "SE")
    a = ids(db)
    with db.write() as conn:
        gamma_track = conn.execute(select(tracks.c.id).where(tracks.c.title == "Gamma 0")).scalar_one()
        conn.execute(insert(track_artists).values(track_id=gamma_track, artist_id=a["Alpha"], role="feat", position=1))
    generate(db)
    assert "Gamma 0" not in titles(db, "country:se")
    assert country_lists(db)["country:se"].track_count == 6


def test_the_playlist_follows_a_changed_country_and_goes_when_it_no_longer_qualifies(lib, db):
    set_country(db, "Alpha", "SE")
    set_country(db, "Beta", "SE")
    generate(db)
    assert country_lists(db)["country:se"].track_count == 6
    set_country(db, "Gamma", "SE", "manual")  # by hand
    generate(db)
    assert country_lists(db)["country:se"].track_count == 8
    set_country(db, "Beta", "NO")
    generate(db)
    assert country_lists(db)["country:se"].track_count == 5
    assert "country:no" not in country_lists(db)  # three tracks
    set_country(db, "Gamma", None, None)
    generate(db)
    assert country_lists(db) == {}  # three tracks of Alpha are left: published, but gone with the country


def test_without_known_countries_there_is_nothing(lib, db):
    generate(db)
    assert country_lists(db) == {}


def test_a_dismissed_country_playlist_does_not_come_back(lib, db):
    set_country(db, "Alpha", "SE")
    set_country(db, "Beta", "SE")
    generate(db)
    with db.write() as conn:
        conn.execute(update(auto_playlists).where(auto_playlists.c.key == "country:se").values(status="dismissed"))
    generate(db)
    assert country_lists(db)["country:se"].status == "dismissed"


def test_a_country_without_a_name_is_left_out(lib, db):
    set_country(db, "Alpha", "QQ")
    set_country(db, "Beta", "QQ")
    generate(db)
    assert country_lists(db) == {}


def test_everyone_sees_the_playlists_without_the_admin_publishing_them(lib, db, admin_client, make_client):
    set_country(db, "Alpha", "SE")
    set_country(db, "Beta", "SE")
    generate(db)
    create_user(db, "bob", USER_PW)
    bob = make_client()
    login(bob, "bob", USER_PW)
    keys = [a["key"] for a in bob.get("/api/v1/autoplaylists").json()]
    assert "country:se" in keys
    assert (
        next(a for a in bob.get("/api/v1/autoplaylists").json() if a["key"] == "country:se")["generator"] == "country"
    )


def test_changing_a_country_by_hand_makes_the_playlists_anew(lib, db, admin_client):
    a = ids(db)
    r = admin_client.put(f"/api/v1/artists/{a['Alpha']}/country", json={"country": "SE"})
    assert r.status_code == 200
    with db.read() as conn:
        assert (
            conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == "autoplaylists")).scalar_one() == 1
        )


def test_names_with_an_article():
    assert countries.from_phrase("SE", "de") == "Schweden"
    assert countries.from_phrase("se", "en") == "Sweden"
    assert countries.from_phrase("US", "de") == "den Vereinigten Staaten"
    assert countries.from_phrase("US", "en") == "the United States"
    assert countries.from_phrase("GB", "de") == "dem Vereinigten Königreich"
    assert countries.name("DE", "en") == "Germany"
    assert countries.known("de") and not countries.known("QQ")
    assert countries.name("QQ", "de") is None and countries.from_phrase("QQ", "en") is None


# --- the country from ListenBrainz ---------------------------------------------------------------


class Net:
    """Stands in for ListenBrainz: records the asked ids, answers from a dict."""

    def __init__(self):
        self.asked: list[list[str]] = []
        self.answers: dict[str, str] = {}
        self.failing = False

    def fetch(self, mbids):
        self.asked.append(list(mbids))
        if self.failing:
            raise OSError("HTTP 503")
        return {m: c for m, c in self.answers.items() if m in mbids}


@pytest.fixture
def net(monkeypatch):
    n = Net()
    monkeypatch.setattr(lb, "fetch_countries", n.fetch)
    return n


@pytest.fixture
def lbl(lib, db, net):
    with db.write() as conn:
        for name in ("Alpha", "Beta"):
            conn.execute(update(artists).where(artists.c.name == name).values(mb_artist_id=MBID[name]))
        update_server_settings(conn, {"listenbrainz_country": "on"})
    net.answers = {MBID["Alpha"]: "SE", MBID["Beta"]: "SE"}
    return lib


def country_of(db, name):
    with db.read() as conn:
        return tuple(
            conn.execute(select(artists.c.country, artists.c.country_source).where(artists.c.name == name)).one()
        )


def test_parse_keeps_the_ids_with_a_country():
    answer = [
        {"artist_mbid": MBID["Alpha"].upper(), "artist_name": "A", "country_code": "se", "area_id": 1},
        {"artist_mbid": MBID["Beta"], "country_code": None},
        {"artist_mbid": MBID["Gamma"], "country_code": "XW"},  # worldwide
        {"artist_mbid": 5, "country_code": "DE"},
        "odd",
    ]
    assert lb.parse(answer) == {MBID["Alpha"]: "SE"}
    with pytest.raises(ValueError):
        lb.parse({"error": "x"})


def test_one_request_for_the_artists_with_an_id_and_no_country(lbl, db, net):
    stats = lb.run_batch(db)
    assert net.asked == [sorted([MBID["Alpha"], MBID["Beta"]])]  # Gamma has no id: asked for by no name
    assert stats == {"artists": 2, "countries": 2, "errors": 0, "left": 0}
    assert country_of(db, "Alpha") == ("SE", "listenbrainz")
    assert country_of(db, "Gamma") == (None, None)
    # asked: not again until the answer is old
    assert lb.run_batch(db)["artists"] == 0 and len(net.asked) == 1
    with db.read() as conn:
        assert [r[0] for r in lb.pending(conn, 5, now_ms() + 91 * DAY)] == []  # they have a country now
        assert lb.counts(conn) == 2


def test_an_artist_without_an_answer_is_remembered_and_asked_again_after_three_months(lbl, db, net):
    net.answers = {}
    lb.run_batch(db)
    assert country_of(db, "Alpha") == (None, None)
    with db.read() as conn:
        assert lb.count_pending(conn) == 0
        assert len(lb.pending(conn, 5, now_ms() + 89 * DAY)) == 0
        assert len(lb.pending(conn, 5, now_ms() + 91 * DAY)) == 2


def test_a_country_set_by_hand_and_one_from_musicbrainz_are_not_asked_for_nor_overwritten(lbl, db, net):
    set_country(db, "Alpha", "NO", "manual")
    set_country(db, "Beta", "DK")
    lb.run_batch(db)
    assert net.asked == []
    assert country_of(db, "Alpha") == ("NO", "manual") and country_of(db, "Beta") == ("DK", "musicbrainz")


def test_an_answer_that_comes_after_a_country_does_not_overwrite_it(lbl, db, net):
    original = lb.pending

    def late(conn, limit, now=None):
        found = original(conn, limit, now)
        set_country(db, "Alpha", "NO", "manual")  # set while the request was on its way
        return found

    lb.pending = late
    try:
        stats = lb.run_batch(db)
    finally:
        lb.pending = original
    assert country_of(db, "Alpha") == ("NO", "manual") and stats["countries"] == 1


def test_the_id_found_by_the_musicbrainz_job_is_enough(lbl, db, net):
    a = ids(db)
    with db.write() as conn:
        conn.execute(
            insert(artist_musicbrainz).values(
                artist_id=a["Gamma"], mbid=MBID["Gamma"], status="ok", version=mb.FIELDS_VERSION, fetched_at=now_ms()
            )
        )
    net.answers[MBID["Gamma"]] = "DE"
    lb.run_batch(db)
    assert country_of(db, "Gamma") == ("DE", "listenbrainz")


def test_musicbrainz_replaces_the_country_from_listenbrainz_but_never_empties_it(lbl, db, net):
    lb.run_batch(db)
    a = ids(db)
    with db.write() as conn:
        mb.store(conn, a["Alpha"], MBID["Alpha"], "ok", mb.ArtistInfo(country=None))
    assert country_of(db, "Alpha") == ("SE", "listenbrainz")  # MusicBrainz knows none: this one stays
    with db.write() as conn:
        mb.store(conn, a["Alpha"], MBID["Alpha"], "ok", mb.ArtistInfo(country="NO"))
        mb.store(conn, a["Beta"], MBID["Beta"], "error", None)
    assert country_of(db, "Alpha") == ("NO", "musicbrainz")  # the order: MusicBrainz before ListenBrainz
    assert country_of(db, "Beta") == ("SE", "listenbrainz")
    with db.write() as conn:
        mb.store(conn, a["Alpha"], MBID["Alpha"], "ok", mb.ArtistInfo(country=None))
    assert country_of(db, "Alpha") == (None, None)  # its own answer taken back


def test_taking_a_manual_country_back_asks_listenbrainz_again(lbl, db, net):
    a = ids(db)
    lb.run_batch(db)
    set_country(db, "Alpha", "NO", "manual")
    with db.write() as conn:
        assert mb.set_country(conn, a["Alpha"], None)
    assert country_of(db, "Alpha") == (None, None)
    lb.run_batch(db)
    assert country_of(db, "Alpha") == ("SE", "listenbrainz")


def test_a_failed_request_is_tried_again_the_next_day(lbl, db, net):
    net.failing = True
    stats = lb.run_batch(db)
    assert (stats["errors"], stats["countries"], stats["left"]) == (1, 0, 0)
    net.failing = False
    with db.read() as conn:
        assert lb.pending(conn, 5) == []
        assert len(lb.pending(conn, 5, now_ms() + 2 * DAY)) == 2
    assert country_of(db, "Alpha") == (None, None)


def test_the_batch_has_a_size_limit(lbl, db, net):
    stats = lb.run_batch(db, batch=1)
    assert stats["artists"] == 1 and stats["left"] == 1 and len(net.asked[0]) == 1


def test_the_request_is_one_post_with_the_ids(monkeypatch):
    seen = {}

    class Resp:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return json.dumps([{"artist_mbid": MBID["Alpha"], "country_code": "SE"}]).encode()

    def urlopen(req, timeout):
        seen["url"], seen["data"], seen["agent"] = req.full_url, json.loads(req.data), req.get_header("User-agent")
        return Resp()

    monkeypatch.setattr(lb.urllib.request, "urlopen", urlopen)
    assert lb.fetch_countries([MBID["Alpha"]]) == {MBID["Alpha"]: "SE"}
    assert seen["url"] == lb.URL and seen["data"] == [{"artist_mbid": MBID["Alpha"]}]
    assert seen["agent"].startswith("audium/")


def test_the_connection_is_off_by_default_and_has_its_own_switch(db, admin_client, make_client):
    assert admin_client.get("/api/v1/admin/settings").json()["listenbrainz_country"] == "off"
    with db.read() as conn:
        assert not lb.enabled(conn)
    create_user(db, "bob", USER_PW)
    bob = make_client()
    login(bob, "bob", USER_PW)
    assert bob.patch("/api/v1/admin/settings", json={"listenbrainz_country": "on"}).status_code == 403
    r = admin_client.patch("/api/v1/admin/settings", json={"listenbrainz_country": "on"})
    assert r.json()["listenbrainz_country"] == "on" and r.json()["musicbrainz_artists"] == "off"
    with db.read() as conn:
        assert lb.enabled(conn)
        assert conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == lb.JOB_TYPE)).scalar_one() == 1


def test_nothing_is_asked_while_the_connection_is_off(lbl, db, net, settings):
    with db.write() as conn:
        update_server_settings(conn, {"listenbrainz_country": "off"})
        lb.enqueue(conn)
    assert Worker(db, "scan", scan_tasks.make_handlers(db, settings)).run_one()
    assert net.asked == []


def run_job(db, settings):
    return Worker(db, "scan", scan_tasks.make_handlers(db, settings)).run_one()


def queued(db, type_):
    with db.read() as conn:
        return conn.execute(
            select(func.count()).select_from(jobs).where(jobs.c.type == type_, jobs.c.status == "queued")
        ).scalar_one()


def test_the_job_asks_in_batches_and_makes_the_playlists_anew_at_the_end(lbl, db, net, settings, monkeypatch):
    monkeypatch.setattr(lb, "run_batch", lambda db_, _orig=lb.run_batch: _orig(db_, batch=1))
    with db.write() as conn:
        lb.enqueue(conn)
    assert run_job(db, settings)
    assert queued(db, lb.JOB_TYPE) == 1 and queued(db, "autoplaylists") == 0  # one is left: the next batch is queued
    with db.write() as conn:
        conn.execute(update(jobs).values(run_after=0))  # not to wait for the pause between the batches
    assert run_job(db, settings)
    assert queued(db, lb.JOB_TYPE) == 0 and queued(db, "autoplaylists") == 1  # done: the playlists follow


def test_the_musicbrainz_job_makes_the_playlists_anew_when_it_is_done(lib, db, settings, monkeypatch):
    monkeypatch.setattr(mb, "run_batch", lambda db_: {"artists": 3, "genres": 0, "no_mbid": 0, "errors": 0, "left": 0})
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "on"})
        mb.enqueue(conn)
    assert run_job(db, settings)
    assert queued(db, "autoplaylists") == 1


def test_the_scheduler_queues_the_question_only_while_on_and_with_something_to_ask(lbl, db, settings):
    scheduler = scan_tasks.ScanScheduler(db, settings)
    with db.write() as conn:
        update_server_settings(conn, {"listenbrainz_country": "off"})
    scheduler._periodic()
    assert queued(db, lb.JOB_TYPE) == 0
    with db.write() as conn:
        update_server_settings(conn, {"listenbrainz_country": "on"})
    scheduler._periodic()
    scheduler._periodic()  # one at a time
    assert queued(db, lb.JOB_TYPE) == 1


def test_the_settings_page_counts(lbl, db, net, admin_client):
    before = admin_client.get("/api/v1/admin/interfaces").json()
    assert (before["listenbrainz_country_known"], before["listenbrainz_country_pending"]) == (0, 2)
    lb.run_batch(db)
    after = admin_client.get("/api/v1/admin/interfaces").json()
    assert (after["listenbrainz_country_known"], after["listenbrainz_country_pending"]) == (2, 0)
    admin_client.patch("/api/v1/admin/settings", json={"listenbrainz_country": "off"})
    assert admin_client.get("/api/v1/admin/interfaces").json()["listenbrainz_country_pending"] == 0
