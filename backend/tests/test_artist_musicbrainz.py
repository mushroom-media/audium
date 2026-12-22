"""Artist genres and countries from MusicBrainz (services/artist_musicbrainz.py). HTTP is never real here: the
requests are replaced by functions that answer from a dict."""

import pytest
from sqlalchemy import delete, func, insert, select, update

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


def artist_answer(mbid, genres, **more):
    return {"id": mbid, "name": "x", "genres": [{"name": n, "count": c, "id": "g"} for n, c in genres], **more}


ANSWERS = {
    MBID["Alpha"]: artist_answer(
        MBID["Alpha"],
        [("indie rock", 12), ("post-punk", 5), ("shoegaze", 3), ("noise pop", 1), ("dream pop", 0)],
        country="DE",
    ),
    # a niche artist: no genres and only a city as area (no code), no error
    MBID["Beta"]: artist_answer(MBID["Beta"], [], country=None, area={"name": "Leipzig", "iso-3166-1-codes": None}),
    # no country, but an area that is a region of one
    MBID["Delta"]: artist_answer(
        MBID["Delta"], [("jazz", 2)], area={"name": "England", "iso-3166-2-codes": ["GB-ENG"]}
    ),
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


# --- the country ---------------------------------------------------------------------------------


def country_of(db, artist_id):
    with db.read() as conn:
        return tuple(
            conn.execute(select(artists.c.country, artists.c.country_source).where(artists.c.id == artist_id)).one()
        )


def test_parse_artist_reads_the_country_or_the_country_of_the_area():
    def parse(**fields):
        return mb.parse_artist({"id": "x", **fields}).country

    assert parse(country="DE") == "DE"
    assert parse(country="de") == "DE"
    assert parse(country=" se ", area={"iso-3166-1-codes": ["DE"]}) == "SE"  # the artist's own country comes first
    assert parse(area={"iso-3166-1-codes": ["FR"]}) == "FR"
    assert parse(country=None, area={"iso-3166-1-codes": ["FR"]}) == "FR"
    # a region of a country: the country part of its code
    assert parse(area={"iso-3166-2-codes": ["GB-ENG"]}) == "GB"
    assert parse(area={"iso-3166-1-codes": [], "iso-3166-2-codes": ["DE-BY", "DE-BE"]}) == "DE"
    # nothing to go on: a city, a missing or odd answer, "worldwide", "Europe", "unknown"
    for odd in (
        {},
        {"area": {"name": "Leipzig"}},
        {"area": {"iso-3166-1-codes": None}},
        {"area": "Leipzig"},
        {"area": {"iso-3166-1-codes": [3, None], "iso-3166-2-codes": ["x"]}},
        {"country": 7},
        {"country": "DEU"},
        {"country": "XW"},
        {"country": "XE"},
        {"country": "XU"},
    ):
        assert parse(**odd) is None
    assert parse(country="XK") == "XK"  # Kosovo is no ISO country but MusicBrainz uses it as one


def test_the_job_stores_the_country_and_a_refresh_corrects_it(lib, db, net):
    mb.run_batch(db)
    a = ids(db)
    assert country_of(db, a["Alpha"]) == ("DE", "musicbrainz")
    assert country_of(db, a["Delta"]) == ("GB", "musicbrainz")  # from the region
    assert country_of(db, a["Beta"]) == (None, None)  # only a city: nothing guessed
    assert country_of(db, a["Gamma"]) == (None, None)  # no id, no sure match
    # MusicBrainz changes its mind (or the city gets a country): the next refresh takes it
    ANSWERS[MBID["Alpha"]] = {**ANSWERS[MBID["Alpha"]], "country": "AT"}
    ANSWERS[MBID["Delta"]] = artist_answer(MBID["Delta"], [("jazz", 2)])
    try:
        with db.write() as conn:
            mb.refresh_all(conn)
        mb.run_batch(db)
    finally:
        ANSWERS[MBID["Alpha"]] = {**ANSWERS[MBID["Alpha"]], "country": "DE"}
        ANSWERS[MBID["Delta"]] = artist_answer(MBID["Delta"], [("jazz", 2)], area={"iso-3166-2-codes": ["GB-ENG"]})
    assert country_of(db, a["Alpha"]) == ("AT", "musicbrainz")
    assert country_of(db, a["Delta"]) == (None, None)


def test_an_error_keeps_the_last_country(lib, db, net):
    mb.run_batch(db)
    a = ids(db)
    with db.write() as conn:
        mb.refresh_all(conn)
    net.failing = {MBID["Alpha"]}
    mb.run_batch(db)
    assert country_of(db, a["Alpha"]) == ("DE", "musicbrainz")


def test_a_country_set_by_hand_is_never_overwritten(lib, db, net):
    a = ids(db)
    with db.write() as conn:
        assert mb.set_country(conn, a["Alpha"], "fr")
        assert mb.set_country(conn, a["Gamma"], "SE")  # no MusicBrainz id at all: by hand only
    assert country_of(db, a["Alpha"]) == ("FR", "manual")
    mb.run_batch(db)
    assert country_of(db, a["Alpha"]) == ("FR", "manual")
    assert country_of(db, a["Gamma"]) == ("SE", "manual")  # "no sure match" does not clear it either
    assert country_of(db, a["Delta"]) == ("GB", "musicbrainz")
    with db.write() as conn:
        mb.refresh_all(conn)
    mb.run_batch(db)
    assert country_of(db, a["Alpha"]) == ("FR", "manual")


def test_the_version_two_answers_are_asked_for_again_and_fill_the_country(lib, db, net):
    a = ids(db)
    with db.write() as conn:  # as after the update: answered with version 1, no country yet
        for name in ("Alpha", "Beta"):
            conn.execute(
                insert(artist_musicbrainz).values(
                    artist_id=a[name], mbid=MBID[name], status="ok", version=1, fetched_at=now_ms()
                )
            )
    with db.read() as conn:
        assert {r[1] for r in mb.pending(conn, 10)} == {"Alpha", "Beta", "Gamma", "Delta"}
    mb.run_batch(db)
    assert status_of(db, a["Alpha"])[2] == mb.FIELDS_VERSION and country_of(db, a["Alpha"]) == ("DE", "musicbrainz")


def test_set_country_refuses_what_is_no_country_and_nobody(db, lib):
    a = ids(db)
    with db.write() as conn:
        assert not mb.set_country(conn, a["Alpha"], "Germany")
        assert not mb.set_country(conn, a["Alpha"], "XW")
        assert not mb.set_country(conn, 9999, "DE")
        assert not mb.set_country(conn, 9999, None)
    assert country_of(db, a["Alpha"]) == (None, None)


def test_the_artist_page_and_the_info_dialog_tell_the_country_and_why_there_is_none(lib, db, net, admin_client):
    a = ids(db)
    info = lambda name: admin_client.get(f"/api/v1/artists/{a[name]}/info").json()  # noqa: E731
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "off"})
    assert info("Gamma") == {"country": None, "country_source": None, "genres": [], "lookup": "off", "has_mbid": False}
    assert info("Alpha")["has_mbid"] is True and info("Alpha")["lookup"] == "off"
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "on"})
    assert info("Alpha")["lookup"] == "waiting"
    net.failing = {MBID["Beta"]}
    mb.run_batch(db)
    assert info("Alpha")["lookup"] == "ok" and info("Gamma")["lookup"] == "no_mbid"
    assert info("Beta")["lookup"] == "error"
    assert info("Alpha")["country"] == "DE" and info("Alpha")["country_source"] == "musicbrainz"
    assert info("Alpha")["genres"][0] == {"name": "Indie Rock", "votes": 12, "auto_id": None}
    assert info("Delta")["has_mbid"] is True  # found by name
    artist = admin_client.get(f"/api/v1/artists/{a['Alpha']}").json()
    assert (artist["country"], artist["country_source"]) == ("DE", "musicbrainz")
    assert admin_client.get(f"/api/v1/artists/{a['Gamma']}").json()["country"] is None
    assert admin_client.get("/api/v1/artists/9999/info").status_code == 404
    assert "country" not in admin_client.get("/api/v1/artists").json()["items"][0]  # lists stay as they were


def test_only_an_admin_sets_the_country_and_taking_it_back_asks_again(lib, db, net, admin_client, make_client):
    a = ids(db)
    url = f"/api/v1/artists/{a['Alpha']}/country"
    mb.run_batch(db)
    r = admin_client.put(url, json={"country": "fr"})
    assert r.status_code == 200 and (r.json()["country"], r.json()["country_source"]) == ("FR", "manual")
    for bad in ("Germany", "1", "D", 5):
        assert admin_client.put(url, json={"country": bad}).status_code == 422
    assert admin_client.put(url, json={}).status_code == 422
    assert admin_client.put("/api/v1/artists/9999/country", json={"country": "DE"}).status_code == 404
    assert admin_client.put(f"/api/v1/artists/{a['Alpha']}/country", json={"country": "XW"}).status_code == 400
    create_user(db, "bob", USER_PW)
    bob = make_client()
    login(bob, "bob", USER_PW)
    assert bob.put(url, json={"country": "IT"}).status_code == 403
    assert bob.get(f"/api/v1/artists/{a['Alpha']}/info").json()["country"] == "FR"  # everybody sees it
    # taking it back: nothing stays, the artist is asked again (the switch is on) and gets MusicBrainz' answer
    with db.write() as conn:
        conn.execute(delete(jobs))
    r = admin_client.put(url, json={"country": None})
    assert r.status_code == 200 and (r.json()["country"], r.json()["country_source"]) == (None, None)
    with db.read() as conn:
        assert conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == mb.JOB_TYPE)).scalar_one() == 1
        assert [r[0] for r in mb.pending(conn, 10)] == [a["Alpha"]]
    mb.run_batch(db)
    assert country_of(db, a["Alpha"]) == ("DE", "musicbrainz")


def test_taking_the_country_back_with_the_switch_off_queues_nothing(lib, db, net, admin_client):
    a = ids(db)
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "off"})
    assert admin_client.put(f"/api/v1/artists/{a['Gamma']}/country", json={"country": "SE"}).status_code == 200
    assert admin_client.put(f"/api/v1/artists/{a['Gamma']}/country", json={"country": None}).status_code == 200
    with db.read() as conn:
        assert conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == mb.JOB_TYPE)).scalar_one() == 0
    assert country_of(db, a["Gamma"]) == (None, None)


def test_settings_page_counts_the_countries(lib, db, net, admin_client):
    a = ids(db)
    assert admin_client.get("/api/v1/admin/interfaces").json()["musicbrainz_artists_with_country"] == 0
    mb.run_batch(db)
    assert admin_client.get("/api/v1/admin/interfaces").json()["musicbrainz_artists_with_country"] == 2  # Alpha, Delta
    with db.write() as conn:
        mb.set_country(conn, a["Gamma"], "SE")
    assert admin_client.get("/api/v1/admin/interfaces").json()["musicbrainz_artists_with_country"] == 3
