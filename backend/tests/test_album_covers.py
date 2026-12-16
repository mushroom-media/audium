import json

import pytest
from sqlalchemy import select, update

from audium.db.schema import albums, covers
from audium.services import album_covers, catalog
from tests.conftest import USER_PW, cover_bytes, create_user, login, tags

MBID = "11111111-2222-3333-4444-555555555555"
OTHER = "66666666-7777-8888-9999-000000000000"


@pytest.fixture
def album(library, db):
    """An album with a folder image; returns its id."""
    library.add("Band/Record/01.mp3", tags("A", artist="Band", album="Record", albumartist="Band"))
    (library.root / "Band/Record/cover.jpg").write_bytes(cover_bytes((0, 0, 255)))
    library.scan()
    with db.read() as conn:
        return conn.execute(select(albums.c.id).where(albums.c.title == "Record")).scalar()


def _cover(db, album_id):
    with db.read() as conn:
        return conn.execute(
            select(covers.c.hash, covers.c.source, albums.c.custom_cover_id)
            .select_from(albums.outerjoin(covers, covers.c.id == albums.c.cover_id))
            .where(albums.c.id == album_id)
        ).one()


class FakeWeb:
    """Answers album_covers.http_get without a network: MusicBrainz searches and CAA images."""

    def __init__(self, releases=(), images=None, fail=False):
        self.releases = list(releases)
        self.images = images or {}
        self.fail = fail
        self.urls: list[str] = []

    def __call__(self, url):
        self.urls.append(url)
        if self.fail:
            raise OSError("no network")
        if url.startswith(album_covers.MB_RELEASE_URL):
            return json.dumps({"releases": self.releases}).encode()
        for mbid, image in self.images.items():
            if f"/release/{mbid}/" in url:
                return image
        return None


@pytest.fixture
def web(monkeypatch):
    fake = FakeWeb()
    monkeypatch.setattr(album_covers, "http_get", fake)
    monkeypatch.setattr(album_covers, "_MB_PAUSE_S", 0)
    return fake


def test_upload_shows_at_once_and_survives_a_rescan(library, db, admin_client, album):
    scanned = _cover(db, album)
    assert scanned.source == "folder"
    r = admin_client.post(f"/api/v1/albums/{album}/cover", content=cover_bytes((250, 0, 0)))
    assert r.status_code == 200, r.text
    assert r.json()["custom_cover"] is True and r.json()["cover"] != scanned.hash
    assert admin_client.get(f"/api/v1/albums/{album}").json()["cover"] == r.json()["cover"]
    assert admin_client.get(f"/api/v1/albums/{album}").json()["custom_cover"] is True

    library.scan(force=True)
    assert _cover(db, album).hash == r.json()["cover"]
    # The music folder is never written to
    assert sorted(p.name for p in (library.root / "Band/Record").iterdir()) == ["01.mp3", "cover.jpg"]


def test_upload_rejects_broken_and_too_big_files(admin_client, album):
    r = admin_client.post(f"/api/v1/albums/{album}/cover", content=b"not an image")
    assert r.status_code == 400 and r.json()["error"]["message"] == "not a readable image"
    r = admin_client.post(f"/api/v1/albums/{album}/cover", content=b"x" * 10_000_001)
    assert r.status_code == 400 and "smaller than 10 MB" in r.json()["error"]["message"]
    assert admin_client.post("/api/v1/albums/9999/cover", content=cover_bytes()).status_code == 404


def test_remove_brings_the_scanned_cover_back_and_deletes_the_image(library, db, admin_client, album):
    scanned = _cover(db, album)
    uploaded = admin_client.post(f"/api/v1/albums/{album}/cover", content=cover_bytes((250, 0, 0))).json()["cover"]
    assert library.covers.exists(uploaded)

    r = admin_client.delete(f"/api/v1/albums/{album}/cover")
    assert r.json() == {"cover": scanned.hash, "custom_cover": False}
    assert not library.covers.exists(uploaded)
    with db.read() as conn:
        assert conn.execute(select(covers).where(covers.c.hash == uploaded)).first() is None
    # Nothing to remove: no change
    assert admin_client.delete(f"/api/v1/albums/{album}/cover").json() == {"cover": scanned.hash, "custom_cover": False}


def test_remove_keeps_an_image_that_is_also_the_scanned_one(library, db, admin_client, album):
    scanned = _cover(db, album)
    folder_image = (library.root / "Band/Record/cover.jpg").read_bytes()
    admin_client.post(f"/api/v1/albums/{album}/cover", content=folder_image)
    admin_client.delete(f"/api/v1/albums/{album}/cover")
    assert _cover(db, album).hash == scanned.hash
    assert library.covers.exists(scanned.hash)


def test_without_any_cover_removing_shows_none(library, db, admin_client):
    library.add("Band/Bare/01.mp3", tags("B", artist="Band", album="Bare"))
    library.scan()
    with db.read() as conn:
        album_id = conn.execute(select(albums.c.id).where(albums.c.title == "Bare")).scalar()
    admin_client.post(f"/api/v1/albums/{album_id}/cover", content=cover_bytes())
    assert admin_client.delete(f"/api/v1/albums/{album_id}/cover").json() == {"cover": None, "custom_cover": False}


def test_search_by_release_id_then_take_it(library, db, admin_client, album, web):
    with db.write() as conn:
        conn.execute(update(albums).where(albums.c.id == album).values(mb_release_id=MBID))
    web.images[MBID] = cover_bytes((0, 250, 0))
    r = admin_client.post(f"/api/v1/albums/{album}/cover/search", json={})
    assert r.status_code == 200, r.text
    out = r.json()
    assert (out["title"], out["artist"], out["found"]["mbid"]) == ("Record", "Band", MBID)
    assert out["found"]["preview"].startswith("data:image/jpeg;base64,")
    assert not any(u.startswith(album_covers.MB_RELEASE_URL) for u in web.urls)  # no search needed
    assert _cover(db, album).custom_cover_id is None  # a preview stores nothing

    r = admin_client.put(f"/api/v1/albums/{album}/cover/online", json={"mbid": MBID})
    assert r.status_code == 200 and r.json()["custom_cover"] is True
    assert _cover(db, album).source == "online"
    library.scan(force=True)
    assert _cover(db, album).source == "online"


def test_search_by_title_and_artist_skips_releases_without_a_cover(admin_client, album, web):
    web.releases = [
        {"id": OTHER, "title": "Record", "artist-credit": [{"name": "Band"}], "date": "2001"},
        {
            "id": MBID,
            "title": "Record",
            "artist-credit": [{"name": "Band", "joinphrase": " & "}, {"name": "Guest"}],
            "date": "2004-05-01",
        },
    ]
    web.images[MBID] = cover_bytes((0, 250, 0))
    out = admin_client.post(f"/api/v1/albums/{album}/cover/search", json={}).json()
    assert out["found"]["mbid"] == MBID
    assert (out["found"]["artist"], out["found"]["year"]) == ("Band & Guest", 2004)
    query = next(u for u in web.urls if u.startswith(album_covers.MB_RELEASE_URL))
    assert "Record" in query and "Band" in query


def test_nothing_found_returns_the_searched_fields_and_another_search(admin_client, db, album, web):
    with db.write() as conn:
        conn.execute(update(albums).where(albums.c.id == album).values(mb_release_id=MBID))
    out = admin_client.post(f"/api/v1/albums/{album}/cover/search", json={}).json()
    assert out == {"title": "Record", "artist": "Band", "found": None}
    # Another title: the release id of the tags no longer applies, MusicBrainz is asked
    web.releases = [{"id": OTHER, "title": "Record (Deluxe)", "artist-credit": [{"name": "Band"}]}]
    web.images[OTHER] = cover_bytes((9, 9, 9))
    out = admin_client.post(f"/api/v1/albums/{album}/cover/search", json={"title": "Record (Deluxe)"}).json()
    assert out["found"]["mbid"] == OTHER
    assert any("Deluxe" in u for u in web.urls)


def test_search_without_network_says_so(admin_client, album, web):
    web.fail = True
    r = admin_client.post(f"/api/v1/albums/{album}/cover/search", json={})
    assert r.status_code == 400 and r.json()["error"]["message"] == "the cover search is not reachable"


def test_only_admins(db, make_client, album, web):
    create_user(db, "user", USER_PW)
    c = make_client()
    login(c, "user", USER_PW)
    assert c.post(f"/api/v1/albums/{album}/cover", content=cover_bytes()).status_code == 403
    assert c.post(f"/api/v1/albums/{album}/cover/search", json={}).status_code == 403
    assert c.put(f"/api/v1/albums/{album}/cover/online", json={"mbid": MBID}).status_code == 403
    assert c.delete(f"/api/v1/albums/{album}/cover").status_code == 403
    assert web.urls == []


def test_subsonic_and_lists_show_the_custom_cover(db, admin_client, album):
    uploaded = admin_client.post(f"/api/v1/albums/{album}/cover", content=cover_bytes((250, 0, 0))).json()["cover"]
    with db.read() as conn:
        assert catalog.cover_of(conn, "album", album) == uploaded  # Subsonic getCoverArt al-<id>
    listed = admin_client.get("/api/v1/albums").json()["items"]
    assert [a["cover"] for a in listed if a["id"] == album] == [uploaded]


def test_the_tracks_show_the_custom_cover_too(library, db, admin_client):
    """The player shows the track's cover: one set by hand counts there too, also for tracks without any."""
    library.add("Band/Bare/01.mp3", tags("B", artist="Band", album="Bare"))
    library.scan()
    with db.read() as conn:
        album_id = conn.execute(select(albums.c.id).where(albums.c.title == "Bare")).scalar()
    track = admin_client.get(f"/api/v1/albums/{album_id}").json()["tracks"][0]
    assert track["cover"] is None
    uploaded = admin_client.post(f"/api/v1/albums/{album_id}/cover", content=cover_bytes()).json()["cover"]

    assert admin_client.get(f"/api/v1/albums/{album_id}").json()["tracks"][0]["cover"] == uploaded
    assert admin_client.get(f"/api/v1/tracks/{track['id']}").json()["cover"] == uploaded
    assert admin_client.get("/api/v1/tracks/by-ids", params={"ids": [track["id"]]}).json()[0]["cover"] == uploaded
    with db.read() as conn:
        assert catalog.cover_of(conn, "track", track["id"]) == uploaded  # Subsonic getCoverArt tr-<id>
        assert catalog.songs(conn, [track["id"]])[0].cover == uploaded

    admin_client.delete(f"/api/v1/albums/{album_id}/cover")
    assert admin_client.get(f"/api/v1/albums/{album_id}").json()["tracks"][0]["cover"] is None
