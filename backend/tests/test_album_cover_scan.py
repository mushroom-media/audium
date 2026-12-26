"""The scan for missing album covers (services/album_cover_scan.py). HTTP is never real here: every
request is answered from a dict."""

import json
import urllib.parse

import pytest
from sqlalchemy import func, select, update

from audium.db.schema import album_online_covers, albums, covers, jobs
from audium.jobs.worker import Worker
from audium.scanner import tasks as scan_tasks
from audium.scanner.covers import CoverStore
from audium.services import album_cover_scan as scan
from audium.services import album_covers
from audium.services.server_settings import update_server_settings
from audium.util import now_ms
from tests.conftest import USER_PW, cover_bytes, create_user, login, tags

REL = "11111111-1111-1111-1111-111111111111"
REL2 = "22222222-2222-2222-2222-222222222222"
GROUP = "99999999-9999-9999-9999-999999999999"
DAY = 86_400_000


class Web:
    """MusicBrainz searches, release lookups and Cover Art Archive images, by URL."""

    def __init__(self):
        self.urls: list[str] = []
        self.releases: list[dict] = []
        self.images: dict[str, bytes] = {}  # "release/<mbid>" or "release-group/<mbid>" -> image
        self.lookups: dict[str, str] = {}  # release id -> release group id
        self.fail = False

    def __call__(self, url):
        self.urls.append(url)
        if self.fail:
            raise OSError("no network")
        if url.startswith(album_covers.MB_RELEASE_URL + "?"):
            return json.dumps({"releases": self.releases}).encode()
        path = urllib.parse.urlsplit(url).path
        if "musicbrainz.org" in url:
            mbid = path.rsplit("/", 1)[-1]
            return json.dumps({"release-group": {"id": self.lookups[mbid]}}).encode() if mbid in self.lookups else None
        return self.images.get(path.split("/", 1)[1].rsplit("/", 1)[0].lstrip("/"))


@pytest.fixture
def web(monkeypatch):
    w = Web()
    monkeypatch.setattr(scan, "http_get", w)
    monkeypatch.setattr(album_covers, "_MB_PAUSE_S", 0)
    return w


@pytest.fixture
def lib(library, db):
    """Three albums without any cover ("Bare", "Tagged" with a release id, "Twin" twice), one with a folder image."""
    library.add("Band/Bare/1.mp3", tags("A", artist="Band", album="Bare", albumartist="Band", track=1))
    library.add("Band/Bare/2.mp3", tags("B", artist="Band", album="Bare", albumartist="Band", track=2))
    library.add("Band/Tagged/1.mp3", tags("C", artist="Band", album="Tagged", albumartist="Band"))
    library.add("Band/Twin/1.mp3", tags("D", artist="Band", album="Twin", albumartist="Band"))
    library.add("Band/Folder/1.mp3", tags("E", artist="Band", album="Folder", albumartist="Band"))
    (library.root / "Band/Folder/cover.jpg").write_bytes(cover_bytes((0, 0, 255)))
    library.scan()
    with db.write() as conn:
        conn.execute(update(albums).where(albums.c.title == "Tagged").values(mb_release_id=REL))
        update_server_settings(conn, {"album_covers_online": "on"})
    return library


def album_id(db, title):
    with db.read() as conn:
        return conn.execute(select(albums.c.id).where(albums.c.title == title)).scalar_one()


def state(db, title):
    with db.read() as conn:
        return conn.execute(
            select(album_online_covers).where(album_online_covers.c.album_id == album_id(db, title))
        ).first()


def shown(db, title):
    with db.read() as conn:
        return conn.execute(
            select(covers.c.hash, covers.c.source)
            .select_from(albums.outerjoin(covers, covers.c.id == albums.c.cover_id))
            .where(albums.c.title == title)
        ).first()


def release(mbid, title="Bare", artist="Band", tracks=2, score=100):
    return {"id": mbid, "title": title, "score": score, "artist-credit": [{"name": artist}], "track-count": tracks}


def run(db, settings, **kw):
    return scan.run_batch(db, CoverStore(settings.covers_dir), **kw)


def test_only_albums_without_a_cover_are_looked_up(lib, db, settings, web):
    with db.read() as conn:
        assert {t.title for t in scan.pending(conn, 10)} == {"Bare", "Tagged", "Twin"}
        assert scan.count_missing(conn) == 3


def test_a_release_id_in_the_tags_gets_the_cover_at_once(lib, db, settings, web):
    web.images[f"release/{REL}"] = cover_bytes((0, 250, 0))
    stats = run(db, settings, only=album_id(db, "Tagged"))
    assert stats["found"] == 1
    assert state(db, "Tagged").status == "found" and shown(db, "Tagged").source == "online"
    assert [u for u in web.urls if "musicbrainz.org" in u] == []  # no search, no lookup


def test_the_release_group_is_tried_when_the_release_has_no_image(lib, db, settings, web):
    web.lookups[REL] = GROUP
    web.images[f"release-group/{GROUP}"] = cover_bytes((0, 250, 0))
    assert run(db, settings, only=album_id(db, "Tagged"))["found"] == 1
    assert any("release-group" in u for u in web.urls)


def test_no_image_anywhere_is_none_with_a_reason(lib, db, settings, web):
    assert run(db, settings, only=album_id(db, "Tagged"))["none"] == 1
    assert (state(db, "Tagged").status, state(db, "Tagged").reason) == ("none", "no_image")


def test_a_search_takes_exactly_one_sure_hit(lib, db, settings, web):
    web.releases = [release(REL2), release(REL, score=90)]
    web.images[f"release/{REL2}"] = cover_bytes((0, 250, 0))
    assert run(db, settings, only=album_id(db, "Bare"))["found"] == 1
    assert state(db, "Bare").mbid == REL2
    query = next(u for u in web.urls if u.startswith(album_covers.MB_RELEASE_URL))
    assert "Bare" in query and "Band" in query


@pytest.mark.parametrize(
    "releases, reason",
    [
        ([release(REL), release(REL2)], "ambiguous"),  # two sure hits
        ([release(REL, tracks=9)], "ambiguous"),  # the number of tracks does not fit
        ([release(REL, title="Other")], "no_id"),
        ([release(REL, artist="Someone")], "no_id"),
        ([release(REL, score=99)], "no_id"),
        ([], "no_id"),
    ],
)
def test_an_unsure_search_takes_nothing(lib, db, settings, web, releases, reason):
    web.releases = releases
    web.images[f"release/{REL}"] = cover_bytes()
    assert run(db, settings, only=album_id(db, "Bare"))["none"] == 1
    assert state(db, "Bare").reason == reason and shown(db, "Bare").hash is None
    assert not any("coverartarchive" in u for u in web.urls)


def test_a_failed_request_is_an_error_that_is_tried_again(lib, db, settings, web):
    web.fail = True
    assert run(db, settings, only=album_id(db, "Tagged"))["errors"] == 1
    assert state(db, "Tagged").status == "error"
    with db.read() as conn:
        assert scan.pending(conn, 10, only=album_id(db, "Tagged")) == []  # not before the next day
        assert [t.title for t in scan.pending(conn, 10, now=now_ms() + 2 * DAY, only=album_id(db, "Tagged"))] == [
            "Tagged"
        ]
    with db.write() as conn:
        scan.start(conn)  # an admin's run tries it at once
    web.fail = False
    web.images[f"release/{REL}"] = cover_bytes()
    assert run(db, settings, only=album_id(db, "Tagged"))["found"] == 1


def test_none_is_not_asked_again_until_the_tags_change_or_six_months_pass(lib, db, settings, web):
    aid = album_id(db, "Bare")
    run(db, settings, only=aid)
    with db.read() as conn:
        assert scan.pending(conn, 10, only=aid) == []
        assert scan.pending(conn, 10, now=now_ms() + 200 * DAY, only=aid)
    with db.write() as conn:
        conn.execute(update(albums).where(albums.c.id == aid).values(mb_release_id=REL2))  # new tags: at once
    with db.read() as conn:
        assert scan.pending(conn, 10, only=aid)[0].mbid == REL2


def test_a_cover_that_shows_up_later_replaces_the_fetched_one(lib, db, settings, web):
    web.images[f"release/{REL}"] = cover_bytes((0, 250, 0))
    run(db, settings, only=album_id(db, "Tagged"))
    fetched = shown(db, "Tagged").hash
    (lib.root / "Band/Tagged/cover.jpg").write_bytes(cover_bytes((250, 0, 0)))
    lib.scan(force=True)
    now = shown(db, "Tagged")
    assert now.hash != fetched and now.source == "folder"
    with db.read() as conn:
        assert scan.pending(conn, 10, only=album_id(db, "Tagged")) == []


def test_removing_the_fetched_cover_locks_the_album(lib, db, settings, web, admin_client):
    web.images[f"release/{REL}"] = cover_bytes((0, 250, 0))
    run(db, settings, only=album_id(db, "Tagged"))
    aid = album_id(db, "Tagged")
    assert admin_client.get(f"/api/v1/albums/{aid}").json()["cover_source"] == "online"
    out = admin_client.delete(f"/api/v1/albums/{aid}/cover").json()
    assert out["cover"] is None and state(db, "Tagged").locked
    with db.read() as conn:
        assert scan.pending(conn, 10, only=aid) == []
        assert conn.execute(select(func.count()).select_from(covers).where(covers.c.source == "online")).scalar() == 0
    assert admin_client.get(f"/api/v1/albums/{aid}").json()["cover_source"] is None


def test_an_uploaded_cover_is_never_replaced(lib, db, settings, web, admin_client):
    aid = album_id(db, "Bare")
    mine = admin_client.post(f"/api/v1/albums/{aid}/cover", content=cover_bytes((1, 2, 3))).json()["cover"]
    with db.read() as conn:
        assert scan.pending(conn, 10, only=aid) == []
    assert run(db, settings, only=aid)["albums"] == 0 and web.urls == []
    assert shown(db, "Bare").hash == mine


def test_the_tracks_of_the_album_show_the_fetched_cover(lib, db, settings, web, admin_client):
    web.images[f"release/{REL}"] = cover_bytes((0, 250, 0))
    run(db, settings, only=album_id(db, "Tagged"))
    track = admin_client.get(f"/api/v1/albums/{album_id(db, 'Tagged')}").json()["tracks"][0]
    assert track["cover"] == shown(db, "Tagged").hash


def test_only_the_two_hosts_are_asked(monkeypatch):
    monkeypatch.setattr(album_covers, "http_get", lambda url: b"x")
    with pytest.raises(ValueError):
        scan.http_get("https://example.org/x")
    assert scan.http_get("https://coverartarchive.org/release/x/front-500") == b"x"


def test_a_run_shows_its_progress_and_can_be_cancelled(lib, db, settings, web, admin_client):
    web.images[f"release/{REL}"] = cover_bytes()
    assert admin_client.get("/api/v1/admin/album-covers").json()["missing"] == 3
    with db.write() as conn:
        update_server_settings(conn, {"album_covers_online": "off"})
    assert admin_client.post("/api/v1/admin/album-covers/scan", json={}).status_code == 400
    with db.write() as conn:
        update_server_settings(conn, {"album_covers_online": "on"})
    started = admin_client.post("/api/v1/admin/album-covers/scan", json={}).json()
    assert (started["total"], started["running"]) == (3, True)
    run(db, settings, batch=2)
    mid = admin_client.get("/api/v1/admin/album-covers").json()
    assert (mid["checked"], mid["found"] + mid["none"] + mid["error"]) == (2, 2)
    after = admin_client.post("/api/v1/admin/album-covers/cancel").json()
    assert after["total"] == 0 and after["checked"] == 0
    missing = admin_client.get("/api/v1/admin/album-covers/missing").json()
    assert missing["total"] == 2  # "Tagged" has its cover now
    assert {i["title"] for i in missing["items"]} <= {"Bare", "Tagged", "Twin"}


def test_the_job_runs_batches_until_done_and_the_scheduler_catches_new_albums(lib, db, settings, web, monkeypatch):
    monkeypatch.setattr(scan, "run_batch", lambda d, s, batch=2, only=None, _o=scan.run_batch: _o(d, s, batch, only))
    with db.write() as conn:
        conn.execute(jobs.delete())
        scan.start(conn)
    handlers = scan_tasks.make_handlers(db, settings)
    assert Worker(db, "scan", handlers).run_one()
    with db.write() as conn:
        assert jobs_queued(conn) == 1  # two were left: the next batch is queued
        conn.execute(update(jobs).values(run_after=0))
    assert Worker(db, "scan", handlers).run_one()
    with db.read() as conn:
        assert scan.run_state(conn) is None and not scan.running(conn)  # done: the run request is gone
    # not automatic: nothing queued by the scheduler for new albums; with "auto" it is
    library_album = album_id(db, "Bare")
    with db.write() as conn:
        conn.execute(
            update(album_online_covers).where(album_online_covers.c.album_id == library_album).values(status=None)
        )
        conn.execute(jobs.delete())
    scan_tasks.ScanScheduler(db, settings)._periodic()
    with db.read() as conn:
        assert jobs_queued(conn) == 0
    with db.write() as conn:
        update_server_settings(conn, {"album_covers_online_auto": "on"})
        conn.execute(jobs.delete())
    scan_tasks.ScanScheduler(db, settings)._periodic()
    with db.read() as conn:
        assert jobs_queued(conn) >= 1


def jobs_queued(conn):
    return conn.execute(
        select(func.count()).select_from(jobs).where(jobs.c.type == scan.JOB_TYPE, jobs.c.status == "queued")
    ).scalar_one()


def test_nothing_is_asked_while_the_switch_is_off(lib, db, settings, web):
    with db.write() as conn:
        update_server_settings(conn, {"album_covers_online": "off"})
        scan.enqueue(conn)
    assert Worker(db, "scan", scan_tasks.make_handlers(db, settings)).run_one()
    assert web.urls == []


def test_the_switches_are_for_admins_only_and_off_by_default(db, make_client, admin_client):
    s = admin_client.get("/api/v1/admin/settings").json()
    assert (s["album_covers_online"], s["album_covers_online_auto"]) == ("off", "off")
    r = admin_client.patch(
        "/api/v1/admin/settings", json={"album_covers_online": "on", "album_covers_online_auto": "on"}
    )
    assert (r.json()["album_covers_online"], r.json()["album_covers_online_auto"]) == ("on", "on")
    assert admin_client.patch("/api/v1/admin/settings", json={"album_covers_online": "maybe"}).status_code == 422
    admin_client.patch("/api/v1/admin/settings", json={"album_covers_online": "off"})
    create_user(db, "user", USER_PW)
    c = make_client()
    login(c, "user", USER_PW)
    for call in (
        c.get("/api/v1/admin/album-covers"),
        c.post("/api/v1/admin/album-covers/scan", json={}),
        c.post("/api/v1/admin/album-covers/cancel"),
        c.get("/api/v1/admin/album-covers/missing"),
    ):
        assert call.status_code == 403


def test_switching_off_cancels_a_run_and_switching_on_starts_the_scheduled_one(lib, db, settings, web, admin_client):
    admin_client.post("/api/v1/admin/album-covers/scan", json={})
    admin_client.patch("/api/v1/admin/settings", json={"album_covers_online": "off"})
    with db.read() as conn:
        assert scan.run_state(conn) is None
    with db.write() as conn:
        conn.execute(jobs.delete())
    admin_client.patch("/api/v1/admin/settings", json={"album_covers_online": "on", "album_covers_online_auto": "on"})
    with db.read() as conn:
        assert jobs_queued(conn) == 1
