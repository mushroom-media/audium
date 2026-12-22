"""Pictures of artists: from Wikimedia Commons (services/artist_images.py, services/wikimedia.py) and by an
admin's hand. HTTP is never real here: every request is replaced by a function that answers from a dict."""

import io
import json

import pytest
from PIL import Image
from sqlalchemy import func, select, update

from audium.db.schema import artist_images, artists, covers, jobs
from audium.jobs.worker import Worker
from audium.scanner import tasks as scan_tasks
from audium.services import artist_images as ai
from audium.services import artist_musicbrainz as mb
from audium.services import wikimedia
from audium.services.server_settings import update_server_settings
from audium.util import now_ms
from tests.conftest import USER_PW, cover_bytes, create_user, login, tags
from tests.test_subsonic import Sub, new_app_password

MBID = {
    "Alpha": "aaaaaaaa-1111-1111-1111-111111111111",
    "Beta": "bbbbbbbb-2222-2222-2222-222222222222",
    "Epsilon": "eeeeeeee-5555-5555-5555-555555555555",
    "Zeta": "ffffffff-6666-6666-6666-666666666666",
    "Gamma": "99999999-7777-7777-7777-777777777777",
    "Delta1": "dddddddd-1111-4444-4444-444444444444",
    "Delta2": "dddddddd-2222-4444-4444-444444444444",
    "Eta": "88888888-8888-8888-8888-888888888888",
    "Iota": "77777777-9999-9999-9999-999999999999",
}
DAY = 86_400_000


def commons(name="Alpha.jpg", **more):
    fields = {
        "thumb_url": f"https://upload.wikimedia.org/thumb/{name}",
        "width": 1200,
        "height": 900,
        "author": "Jane Doe",
        "license": "CC BY-SA 4.0",
        "license_url": "https://creativecommons.org/licenses/by-sa/4.0",
        "page_url": f"https://commons.wikimedia.org/wiki/File:{name}",
    }
    return wikimedia.CommonsFile(**{**fields, **more})


class Net:
    """Stands in for MusicBrainz, Wikidata and Commons; records what was asked."""

    def __init__(self):
        self.asked: list[tuple] = []
        self.failing: set[str] = set()
        self.wikidata = {MBID["Alpha"]: "Q1", MBID["Epsilon"]: "Q5", MBID["Zeta"]: "Q6", MBID["Gamma"]: "Q7"}
        self.names = {"Q1": "Alpha.jpg", "Q6": "Zeta.jpg", "Q7": "Gamma.jpg"}  # Q5 has no picture
        self.files = {"Alpha.jpg": commons("Alpha.jpg"), "Gamma.jpg": commons("Gamma.jpg")}  # Zeta.jpg: not usable
        self.pictures = {"Alpha.jpg": cover_bytes((200, 30, 30), 800), "Gamma.jpg": cover_bytes((30, 200, 30), 800)}
        self.exact = {"Gamma": [MBID["Gamma"]], "Delta": [MBID["Delta1"], MBID["Delta2"]], "Eta": [MBID["Eta"]]}
        self.groups = {
            MBID["Gamma"]: {"gamma one", "gamma two", "something else"},
            MBID["Delta1"]: {"delta one", "delta two"},
            MBID["Delta2"]: {"delta one", "delta two"},
            MBID["Eta"]: {"unrelated"},
        }

    def fetch_artist(self, mbid):
        self.asked.append(("musicbrainz", mbid))
        if mbid in self.failing:
            raise OSError("HTTP 503")
        return mb.ArtistInfo(wikidata=self.wikidata.get(mbid))

    def image_name(self, item):
        self.asked.append(("wikidata", item))
        return self.names.get(item)

    def commons_file(self, name):
        self.asked.append(("commons", name))
        return self.files.get(name)

    def download(self, url):
        self.asked.append(("download", url.rsplit("/", 1)[-1]))
        return self.pictures[url.rsplit("/", 1)[-1]]

    def search_exact(self, name):
        self.asked.append(("search", name))
        return self.exact.get(name, [])

    def release_groups(self, mbid):
        self.asked.append(("groups", mbid))
        return self.groups.get(mbid, set())


@pytest.fixture
def net(monkeypatch):
    n = Net()
    monkeypatch.setattr(mb, "fetch_artist", n.fetch_artist)
    monkeypatch.setattr(wikimedia, "wikidata_image_name", n.image_name)
    monkeypatch.setattr(wikimedia, "commons_file", n.commons_file)
    monkeypatch.setattr(wikimedia, "download", n.download)
    monkeypatch.setattr(ai, "search_exact_mbids", n.search_exact)
    monkeypatch.setattr(ai, "release_group_titles", n.release_groups)
    monkeypatch.setattr(ai, "PAUSE_S", 0)
    return n


@pytest.fixture
def lib(library, db, net):
    """Alpha, Beta, Epsilon, Zeta with an id in the tags; Gamma, Delta, Eta, Iota without one."""
    for artist in ("Alpha", "Beta", "Epsilon", "Zeta", "Gamma", "Delta", "Eta"):
        for album in ("One", "Two"):
            library.add(
                f"{artist}/{album}/1.mp3",
                tags(f"{artist} {album}", artist=artist, album=f"{artist} {album}", albumartist=artist, date="2000"),
                picture=cover_bytes((90, 90, 90))
                if album == "One"
                else None,  # the album cover an artist falls back to
            )
    library.add("Iota/1.mp3", tags("Single", artist="Iota", album="Mix", albumartist="Various"))  # no album of its own
    library.scan()
    with db.write() as conn:
        for name in ("Alpha", "Beta", "Epsilon", "Zeta"):
            conn.execute(update(artists).where(artists.c.name == name).values(mb_artist_id=MBID[name]))
        update_server_settings(conn, {"musicbrainz_artists": "on", "wikimedia_images": "on"})
    return library


def ids(db):
    with db.read() as conn:
        return dict(conn.execute(select(artists.c.name, artists.c.id)).tuples().all())


def row_of(db, artist_id):
    with db.read() as conn:
        return conn.execute(select(artist_images).where(artist_images.c.artist_id == artist_id)).first()


def cover_of(db, name, column="cover_id"):
    """(hash, source) of the artist's shown picture, None if it has none."""
    with db.read() as conn:
        return conn.execute(
            select(covers.c.hash, covers.c.source)
            .select_from(artists.join(covers, covers.c.id == getattr(artists.c, column)))
            .where(artists.c.name == name)
        ).first()


def run(db, library, **kw):
    return ai.run_batch(db, library.covers, kw.pop("batch", 100), pause=lambda s: None, **kw)


# --- Wikidata and Commons ------------------------------------------------------------------------


def test_the_wikidata_item_of_a_link():
    assert wikimedia.wikidata_item("https://www.wikidata.org/wiki/Q42") == "Q42"
    assert wikimedia.wikidata_item("http://wikidata.org/wiki/Q42/") == "Q42"
    for bad in (
        "",
        "https://example.org/wiki/Q42",
        "https://www.wikidata.org/wiki/Property:P18",
        "ftp://www.wikidata.org/Q1",
    ):
        assert wikimedia.wikidata_item(bad) is None


def test_the_picture_of_an_item_is_the_preferred_one_never_a_deprecated_one():
    def claim(value, rank="normal"):
        return {"rank": rank, "mainsnak": {"datavalue": {"value": value}}}

    claims = {"claims": {"P18": [claim("old.jpg", "deprecated"), claim("a.jpg"), claim("b.jpg", "preferred")]}}
    assert wikimedia.image_name(claims) == "b.jpg"
    assert wikimedia.image_name({"claims": {"P18": [claim("old.jpg", "deprecated"), claim("a.jpg")]}}) == "a.jpg"
    for none in (
        None,
        [],
        {},
        {"claims": []},
        {"claims": {"P18": [claim("old.jpg", "deprecated"), None, {}, claim(3)]}},
    ):
        assert wikimedia.image_name(none) is None


def test_the_requests_ask_for_ids_and_file_names_only(monkeypatch):
    seen = []

    def get_json(url, params):
        seen.append((url, params))
        if url == wikimedia.WIKIDATA_API:
            return {"claims": {"P18": [{"mainsnak": {"datavalue": {"value": "A b.jpg"}}}]}}
        return {}

    monkeypatch.setattr(wikimedia, "get_json", get_json)
    assert wikimedia.wikidata_image_name("Q42") == "A b.jpg"
    assert wikimedia.wikidata_image_name("not an item") is None  # nothing is sent for it
    assert wikimedia.commons_file("A b.jpg") is None
    assert [u for u, _p in seen] == [wikimedia.WIKIDATA_API, wikimedia.COMMONS_API]
    assert seen[0][1]["entity"] == "Q42" and seen[1][1]["titles"] == "File:A b.jpg"


def commons_answer(**more):
    info = {
        "mime": "image/jpeg",
        "width": 1000,
        "height": 800,
        "thumburl": "https://upload.wikimedia.org/thumb/x.jpg",
        "descriptionurl": "https://commons.wikimedia.org/wiki/File:x.jpg",
        "extmetadata": {
            "Artist": {"value": '<a href="//commons.wikimedia.org/wiki/User:Jane">Jane &amp; Joe</a>'},
            "LicenseShortName": {"value": "CC BY-SA 4.0"},
            "LicenseUrl": {"value": "https://creativecommons.org/licenses/by-sa/4.0"},
        },
        **more,
    }
    return {"query": {"pages": [{"title": "File:x.jpg", "imageinfo": [info]}]}}


def test_a_commons_file_with_a_free_licence_is_taken_with_its_credit():
    f = wikimedia.parse_commons(commons_answer())
    assert (f.author, f.license, f.width, f.height) == ("Jane & Joe", "CC BY-SA 4.0", 1000, 800)
    assert f.license_url == "https://creativecommons.org/licenses/by-sa/4.0"
    assert f.page_url == "https://commons.wikimedia.org/wiki/File:x.jpg"
    for free in ("CC BY 2.0", "CC0", "CC0 1.0", "Public domain", "PD-old", "CC BY-SA 3.0 de", "cc by-sa 4.0"):
        assert wikimedia.free_license(free), free
    for not_free in ("", None, "GFDL", "Fair use", "All rights reserved", "CC BY-NC 4.0", "CC BY-ND 4.0 x y z"):
        assert not wikimedia.free_license(not_free), not_free


def test_a_commons_file_that_may_not_be_used_is_none():
    def meta(**fields):
        a = commons_answer()
        info = a["query"]["pages"][0]["imageinfo"][0]
        info["extmetadata"].update(fields.pop("meta", {}))
        info.update(fields)
        return a

    assert wikimedia.parse_commons(meta(mime="image/svg+xml")) is None
    assert wikimedia.parse_commons(meta(width=299)) is None
    assert wikimedia.parse_commons(meta(height=120)) is None
    assert wikimedia.parse_commons(meta(width="wide")) is None
    assert wikimedia.parse_commons(meta(thumburl="https://evil.example/x.jpg")) is None
    assert wikimedia.parse_commons(meta(thumburl="http://upload.wikimedia.org/x.jpg")) is None
    assert wikimedia.parse_commons(meta(thumburl=None)) is None
    assert wikimedia.parse_commons(meta(descriptionurl=None)) is None
    assert wikimedia.parse_commons(meta(meta={"LicenseShortName": {"value": "GFDL"}})) is None
    assert wikimedia.parse_commons(meta(meta={"LicenseShortName": {}})) is None
    for odd in (None, [], {}, {"query": {}}, {"query": {"pages": [{"missing": True}]}}, {"query": {"pages": ["x"]}}):
        assert wikimedia.parse_commons(odd) is None
    # no author named, and a licence link that is no https address: kept without
    f = wikimedia.parse_commons(meta(meta={"Artist": {"value": "<br>"}, "LicenseUrl": {"value": "javascript:x"}}))
    assert f.author is None and f.license_url is None


def jpeg_of(width, height, mode="RGB", fmt="JPEG", exif=None):
    out = io.BytesIO()
    img = Image.new(mode, (width, height), (10, 20, 30) if mode == "RGB" else (10, 20, 30, 0))
    # a bright band at the top shows where the square is cut from
    img.paste((250, 250, 250) if mode == "RGB" else (250, 250, 250, 255), (0, 0, width, 20))
    img.save(out, fmt)
    return out.getvalue()


def test_the_picture_is_cut_square_portraits_near_the_top_landscapes_in_the_middle():
    portrait = Image.open(io.BytesIO(wikimedia.square_jpeg(jpeg_of(400, 800))))
    assert portrait.size == (400, 400) and portrait.format == "JPEG"
    assert portrait.getpixel((200, 2))[0] < 200  # cut 15 % of the spare height from the top: the band is gone
    landscape = Image.open(io.BytesIO(wikimedia.square_jpeg(jpeg_of(900, 400))))
    assert landscape.size == (400, 400) and landscape.getpixel((200, 5))[0] > 200  # full height: the band stays
    # transparency becomes white, not black
    flat = Image.open(io.BytesIO(wikimedia.square_jpeg(jpeg_of(500, 500, "RGBA", "PNG"))))
    assert flat.getpixel((250, 300))[0] > 240
    for bad in (jpeg_of(299, 800), jpeg_of(800, 299), b"not an image", b""):
        assert wikimedia.square_jpeg(bad) is None


def test_the_picture_is_downloaded_only_from_wikimedia(monkeypatch):
    class Resp:
        def __init__(self, data):
            self.data = data

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self, n):
            return self.data[:n]

    asked = []

    def urlopen(req, timeout):
        asked.append(req.full_url)
        return Resp(b"x" * 11_000_000 if "big" in req.full_url else b"bytes")

    monkeypatch.setattr(wikimedia.urllib.request, "urlopen", urlopen)
    assert wikimedia.download("https://upload.wikimedia.org/a.jpg") == b"bytes"
    for bad in (
        "https://evil.example/a.jpg",
        "http://upload.wikimedia.org/a.jpg",
        "https://upload.wikimedia.org.evil.example/a",
    ):
        with pytest.raises(ValueError):
            wikimedia.download(bad)
    with pytest.raises(ValueError):
        wikimedia.download("https://upload.wikimedia.org/big.jpg")
    assert asked == ["https://upload.wikimedia.org/a.jpg", "https://upload.wikimedia.org/big.jpg"]


def test_musicbrainz_names_the_wikidata_item_in_its_url_relations():
    def rel(kind, url):
        return {"type": kind, "url": {"resource": url}}

    answer = {
        "id": MBID["Alpha"],
        "relations": [
            None,
            rel("official homepage", "https://example.org"),
            {"type": "wikidata", "url": None},
            rel("wikidata", "https://example.org/wiki/Q1"),
            rel("wikidata", "https://www.wikidata.org/wiki/Q42"),
        ],
    }
    assert mb.parse_artist(answer).wikidata == "Q42"
    assert mb.parse_artist({"id": "x"}).wikidata is None
    assert mb.parse_artist({"id": "x", "relations": [rel("wikidata", 3)]}).wikidata is None


# --- the lookup ----------------------------------------------------------------------------------


def test_a_sure_match_gets_its_picture_with_author_and_licence(lib, db, net):
    stats = run(db, lib)
    a = ids(db)
    assert stats["artists"] == 8 and stats["found"] == 2 and stats["errors"] == 0
    r = row_of(db, a["Alpha"])
    assert (r.status, r.reason, r.mbid, r.tag_id) == ("found", None, MBID["Alpha"], MBID["Alpha"])
    assert (r.credit_author, r.credit_license) == ("Jane Doe", "CC BY-SA 4.0")
    assert r.credit_url == "https://commons.wikimedia.org/wiki/File:Alpha.jpg"
    picture = cover_of(db, "Alpha")
    assert picture.source == "wikimedia" and lib.covers.exists(picture.hash)
    assert cover_of(db, "Alpha", "own_cover_id").hash == picture.hash
    assert Image.open(lib.covers.path(picture.hash, 600)).size == (600, 600)  # cut square
    # nothing sure: the album cover stays (not the artist's own picture)
    assert cover_of(db, "Beta", "own_cover_id") is None and cover_of(db, "Beta").source == "embedded"
    # the music folder is never written to
    assert sorted(p.name for p in (lib.root / "Alpha").iterdir()) == ["One", "Two"]


def test_no_sure_picture_says_why(lib, db, net):
    run(db, lib)
    a = ids(db)

    def why(name):
        r = row_of(db, a[name])
        return (r.status, r.reason)

    assert why("Beta") == ("none", "no_wikidata")  # MusicBrainz knows no Wikidata item
    assert why("Epsilon") == ("none", "no_image")  # the item has no picture
    assert why("Zeta") == ("none", "unusable")  # the file has no free licence
    assert why("Iota") == ("none", "no_mbid")
    for name in ("Beta", "Epsilon", "Zeta", "Iota"):
        assert cover_of(db, name, "own_cover_id") is None


def test_an_artist_without_an_id_is_taken_only_if_the_library_confirms_one_namesake(lib, db, net):
    run(db, lib)
    a = ids(db)
    assert row_of(db, a["Gamma"]).status == "found" and row_of(db, a["Gamma"]).mbid == MBID["Gamma"]
    assert cover_of(db, "Gamma", "own_cover_id").source == "wikimedia"
    # two namesakes with the same albums: the library cannot tell them apart
    assert (row_of(db, a["Delta"]).status, row_of(db, a["Delta"]).reason) == ("none", "no_mbid")
    # one artist of that name, but not the one with these albums
    assert (row_of(db, a["Eta"]).status, row_of(db, a["Eta"]).reason) == ("none", "no_mbid")
    # nothing to confirm a name with (no album of its own): nothing is even asked
    assert ("search", "Iota") not in net.asked
    # an artist with an id in the tags is not searched by name
    assert [c for c in net.asked if c[0] == "search"] == [("search", "Delta"), ("search", "Eta"), ("search", "Gamma")]


def test_the_titles_must_match_two_albums_or_the_only_one():
    titles = {"a", "b", "c"}
    assert ai.confirmed({"a", "b", "x"}, titles)
    assert not ai.confirmed({"a", "x"}, titles)
    assert ai.confirmed({"a", "x"}, {"a"})  # one album in the library: one is enough
    assert not ai.confirmed({"a"}, set())
    assert not ai.confirmed(set(), {"a"})


def test_the_name_search_and_the_release_groups_are_read_with_care(monkeypatch):
    seen = []

    def get_json(url, params):
        seen.append(params)
        if "query" in params:
            return {
                "artists": [
                    {"id": MBID["Alpha"], "name": 'Al "pha"', "score": 100},
                    {"id": MBID["Beta"], "name": "Alpha", "score": 90},  # not a sure match
                    {"id": "not-an-id", "name": "Alpha", "score": 100},
                    {"id": MBID["Epsilon"], "name": "ÁLPHA ", "score": 100},  # accents and case do not count
                    "x",
                ]
            }
        return {"release-groups": [{"title": "Éins"}, {"title": 5}, None]}

    monkeypatch.setattr(ai, "get_json", get_json)
    assert ai.search_exact_mbids("Alpha") == [MBID["Epsilon"]]
    assert seen[0]["query"] == 'artist:"Alpha"'
    ai.search_exact_mbids('Al"pha\\')
    assert seen[1]["query"] == 'artist:"Alpha"'  # quote and backslash cannot break the phrase
    assert ai.release_group_titles(MBID["Alpha"]) == {"eins"}
    monkeypatch.setattr(ai, "get_json", lambda url, params: [])
    assert ai.search_exact_mbids("x") == [] and ai.release_group_titles("x") == set()


def test_what_musicbrainz_job_knows_saves_a_request(lib, db, net):
    mb.run_batch(db, fetch=net.fetch_artist, lookup=lambda name: None, pause=lambda s: None)
    net.asked.clear()
    run(db, lib)
    # the Wikidata item came with the genres and the country: no second MusicBrainz request for Alpha
    assert ("musicbrainz", MBID["Alpha"]) not in net.asked
    assert ("wikidata", "Q1") in net.asked and row_of(db, ids(db)["Alpha"]).status == "found"


def test_a_failed_request_is_tried_again_the_next_day(lib, db, net):
    net.failing = {MBID["Alpha"]}
    assert run(db, lib)["errors"] == 1
    a = ids(db)
    assert row_of(db, a["Alpha"]).status == "error" and cover_of(db, "Alpha", "own_cover_id") is None
    with db.read() as conn:
        assert [t.id for t in ai.pending(conn, 10)] == []
        assert [t.id for t in ai.pending(conn, 10, now_ms() + 2 * DAY)] == [a["Alpha"]]
    net.failing.clear()
    with db.write() as conn:
        conn.execute(update(artist_images).values(fetched_at=now_ms() - 2 * DAY))
    assert run(db, lib)["found"] == 1 and row_of(db, a["Alpha"]).status == "found"


def test_answers_are_not_asked_for_again_until_six_months_are_over(lib, db, net):
    run(db, lib)
    net.asked.clear()
    assert run(db, lib)["artists"] == 0 and net.asked == []
    with db.read() as conn:
        assert ai.count_pending(conn) == 0
        assert ai.pending(conn, 20, now_ms() + 180 * DAY) == []
        due = ai.pending(conn, 20, now_ms() + 184 * DAY)
    # "none" is asked again; what was found stays
    assert sorted(t.name for t in due) == ["Beta", "Delta", "Epsilon", "Eta", "Iota", "Zeta"]


def test_a_new_id_in_the_tags_asks_again_and_a_picture_of_another_artist_goes(lib, db, net):
    run(db, lib)
    a = ids(db)
    old = cover_of(db, "Alpha").hash
    other = "12345678-aaaa-bbbb-cccc-123456789abc"
    net.wikidata[other] = None  # the new artist has no Wikidata item
    with db.write() as conn:
        conn.execute(update(artists).where(artists.c.id == a["Alpha"]).values(mb_artist_id=other))
    assert run(db, lib)["artists"] == 1
    r = row_of(db, a["Alpha"])
    assert (r.status, r.reason, r.mbid, r.tag_id) == ("none", "no_wikidata", other, other)
    assert r.web_cover_id is None and r.credit_license is None
    assert cover_of(db, "Alpha", "own_cover_id") is None and not lib.covers.exists(old)  # the files are gone too


def test_an_error_keeps_the_last_picture(lib, db, net):
    run(db, lib)
    a = ids(db)
    picture = cover_of(db, "Alpha").hash
    other = "12345678-aaaa-bbbb-cccc-123456789abc"
    net.failing = {other}
    with db.write() as conn:
        conn.execute(update(artists).where(artists.c.id == a["Alpha"]).values(mb_artist_id=other))
    assert run(db, lib)["errors"] == 1
    assert cover_of(db, "Alpha").hash == picture and row_of(db, a["Alpha"]).status == "error"


def test_a_better_picture_replaces_the_old_one(lib, db, net):
    run(db, lib)
    a = ids(db)
    old = cover_of(db, "Alpha").hash
    net.pictures["Alpha.jpg"] = cover_bytes((20, 20, 230), 800)
    with db.write() as conn:
        conn.execute(update(artist_images).where(artist_images.c.artist_id == a["Alpha"]).values(status=None))
    run(db, lib)
    new = cover_of(db, "Alpha").hash
    assert new != old and lib.covers.exists(new) and not lib.covers.exists(old)


def test_a_picture_that_cannot_be_read_is_none(lib, db, net):
    net.pictures["Alpha.jpg"] = b"<html>not a picture"
    run(db, lib)
    r = row_of(db, ids(db)["Alpha"])
    assert (r.status, r.reason) == ("none", "unusable")


# --- what the artist shows -----------------------------------------------------------------------


def test_artist_jpg_comes_before_the_picture_from_wikimedia_and_it_is_never_looked_up(lib, db, net):
    (lib.root / "Beta/artist.jpg").write_bytes(cover_bytes((250, 250, 0)))
    (lib.root / "Alpha/artist.jpg").write_bytes(cover_bytes((0, 250, 250)))
    lib.scan()
    stats = run(db, lib)
    assert stats["artists"] == 6  # Alpha and Beta have a picture of their own
    assert cover_of(db, "Alpha").source == "artist"
    # taking artist.jpg away makes the artist a case for the lookup
    (lib.root / "Alpha/artist.jpg").unlink()
    lib.scan()
    assert cover_of(db, "Alpha").source == "embedded"
    run(db, lib)
    assert cover_of(db, "Alpha").source == "wikimedia"
    # and adding it again hides the one from Wikimedia, but keeps it
    (lib.root / "Alpha/artist.jpg").write_bytes(cover_bytes((0, 250, 250)))
    lib.scan()
    assert cover_of(db, "Alpha").source == "artist" and row_of(db, ids(db)["Alpha"]).web_cover_id is not None


def test_users_who_do_not_want_album_covers_for_artists_see_the_own_picture_only(lib, db, net, admin_client):
    run(db, lib)
    a = ids(db)
    admin_client.patch("/api/v1/auth/me/settings", json={"artist_images": "off"})
    shown = {x["name"]: x["cover"] for x in admin_client.get("/api/v1/artists").json()["items"]}
    assert shown["Alpha"] == cover_of(db, "Alpha").hash and shown["Beta"] is None
    admin_client.patch("/api/v1/auth/me/settings", json={"artist_images": "on"})
    assert admin_client.get(f"/api/v1/artists/{a['Beta']}").json()["cover"] is not None


def test_the_credit_is_shown_with_the_picture_from_wikimedia_only(lib, db, net, admin_client):
    run(db, lib)
    a = ids(db)
    credit = admin_client.get(f"/api/v1/artists/{a['Alpha']}").json()["image_credit"]
    assert credit == {
        "author": "Jane Doe",
        "license": "CC BY-SA 4.0",
        "license_url": "https://creativecommons.org/licenses/by-sa/4.0",
        "page_url": "https://commons.wikimedia.org/wiki/File:Alpha.jpg",
    }
    assert admin_client.get(f"/api/v1/artists/{a['Beta']}").json()["image_credit"] is None
    assert "image_credit" not in admin_client.get("/api/v1/artists").json()["items"][0]
    # an own picture hides the credit
    assert admin_client.post(f"/api/v1/artists/{a['Alpha']}/image", content=cover_bytes((1, 2, 3))).status_code == 200
    assert admin_client.get(f"/api/v1/artists/{a['Alpha']}").json()["image_credit"] is None


# --- by hand -------------------------------------------------------------------------------------


def test_an_upload_comes_before_everything_and_a_lookup_never_touches_it(lib, db, net, admin_client):
    run(db, lib)
    a = ids(db)
    wiki = cover_of(db, "Alpha").hash
    r = admin_client.post(f"/api/v1/artists/{a['Alpha']}/image", content=cover_bytes((1, 200, 3)))
    assert r.status_code == 200, r.text
    assert r.json()["source"] == "upload" and r.json()["cover"] != wiki and not r.json()["locked"]
    assert admin_client.get(f"/api/v1/artists/{a['Alpha']}").json()["cover"] == r.json()["cover"]
    assert lib.covers.exists(wiki)  # still there for "search again"
    # a rescan and a lookup (even a full one) leave it
    lib.scan(force=True)
    with db.write() as conn:
        ai.start(conn, full=True)
    net.asked.clear()
    run(db, lib)
    assert cover_of(db, "Alpha").hash == r.json()["cover"] and ("musicbrainz", MBID["Alpha"]) not in net.asked
    # a new upload replaces it and the old file goes
    second = admin_client.post(f"/api/v1/artists/{a['Alpha']}/image", content=cover_bytes((200, 200, 3))).json()
    assert second["cover"] != r.json()["cover"] and not lib.covers.exists(r.json()["cover"])


def test_an_upload_must_be_a_small_enough_jpeg_png_or_webp(lib, db, admin_client):
    a = ids(db)["Beta"]
    url = f"/api/v1/artists/{a}/image"
    assert admin_client.post(url, content=b"not an image").json()["error"]["message"].startswith("the picture must be")
    gif = io.BytesIO()
    Image.new("P", (400, 400)).save(gif, "GIF")
    assert admin_client.post(url, content=gif.getvalue()).status_code == 400
    assert admin_client.post(url, content=b"x" * 10_000_001).status_code == 400
    big_header = admin_client.post(url, content=b"x", headers={"content-length": "10000001"})
    assert big_header.status_code == 400
    for fmt in ("PNG", "WEBP", "JPEG"):
        out = io.BytesIO()
        Image.new("RGB", (400, 400), (9, 9, 9)).save(out, fmt)
        assert admin_client.post(url, content=out.getvalue()).status_code == 200
    # an unreadable image of a good format, and an artist that does not exist
    cut = io.BytesIO()
    Image.new("RGB", (400, 400), (9, 9, 9)).save(cut, "JPEG")
    assert admin_client.post(url, content=cut.getvalue()[:60]).status_code == 400
    assert admin_client.post("/api/v1/artists/99999/image", content=cut.getvalue()).status_code == 404


def test_removing_the_picture_locks_the_artist_and_hides_artist_jpg_too(lib, db, net, admin_client):
    (lib.root / "Beta/artist.jpg").write_bytes(cover_bytes((250, 250, 0)))
    lib.scan()
    run(db, lib)
    a = ids(db)
    assert admin_client.get(f"/api/v1/artists/{a['Beta']}/image").json()["source"] == "folder"
    r = admin_client.delete(f"/api/v1/artists/{a['Beta']}/image")
    assert r.status_code == 200 and r.json()["locked"] and r.json()["source"] is None and r.json()["cover"] is None
    assert cover_of(db, "Beta").source == "embedded"  # the album cover shows again
    assert (lib.root / "Beta/artist.jpg").exists()  # the music folder is never written to
    # the lookup leaves a removed artist alone, also a full one, also after a rescan
    run(db, lib)
    lib.scan(force=True)
    with db.write() as conn:
        ai.start(conn, full=True)
    net.asked.clear()
    run(db, lib)
    assert ("musicbrainz", MBID["Beta"]) not in net.asked and cover_of(db, "Beta").source == "embedded"
    # the removed one from Wikimedia goes too, and its file
    wiki = cover_of(db, "Alpha").hash
    assert admin_client.delete(f"/api/v1/artists/{a['Alpha']}/image").json()["source"] is None
    assert not lib.covers.exists(wiki) and row_of(db, a["Alpha"]).web_cover_id is None
    # an upload lifts the lock
    r = admin_client.post(f"/api/v1/artists/{a['Alpha']}/image", content=cover_bytes((9, 90, 9)))
    assert r.json()["source"] == "upload" and not r.json()["locked"]
    assert admin_client.delete("/api/v1/artists/99999/image").status_code == 404


def test_search_again_lifts_the_removal_and_looks_the_artist_up_at_once(lib, db, net, admin_client):
    run(db, lib)
    a = ids(db)
    admin_client.delete(f"/api/v1/artists/{a['Alpha']}/image")
    r = admin_client.post(f"/api/v1/artists/{a['Alpha']}/image/search")
    assert r.status_code == 200 and not r.json()["locked"] and r.json()["status"] is None and r.json()["search_on"]
    with db.read() as conn:
        queued = conn.execute(select(jobs.c.payload_json).where(jobs.c.type == ai.JOB_TYPE)).scalars().all()
    assert [json.loads(p) for p in queued] == [{"only": a["Alpha"]}]
    worker = Worker(db, "scan", scan_tasks.make_handlers(db, lib.settings))
    net.asked.clear()
    assert worker.run_one()  # only this artist, though no run was asked for
    assert row_of(db, a["Alpha"]).status == "found"
    assert ("musicbrainz", MBID["Beta"]) not in net.asked and ("search", "Gamma") not in net.asked
    assert admin_client.get(f"/api/v1/artists/{a['Alpha']}/image").json()["source"] == "wikimedia"
    assert admin_client.post("/api/v1/artists/99999/image/search").status_code == 404
    # connections off: lifted, but nothing is queued
    with db.write() as conn:
        update_server_settings(conn, {"wikimedia_images": "off"})
    admin_client.delete(f"/api/v1/artists/{a['Alpha']}/image")
    assert admin_client.post(f"/api/v1/artists/{a['Alpha']}/image/search").json()["search_on"] is False
    with db.read() as conn:
        assert conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == ai.JOB_TYPE)).scalar_one() == 1


def test_only_admins_may_look_at_or_change_pictures(lib, db, net, admin_client, make_client):
    a = ids(db)["Alpha"]
    create_user(db, "bob", USER_PW)
    bob = make_client()
    login(bob, "bob", USER_PW)
    url = f"/api/v1/artists/{a}/image"
    assert bob.get(url).status_code == 403
    assert bob.post(url, content=cover_bytes()).status_code == 403
    assert bob.delete(url).status_code == 403
    assert bob.post(url + "/search").status_code == 403
    assert bob.get("/api/v1/admin/artist-images").status_code == 403
    assert bob.post("/api/v1/admin/artist-images/scan", json={}).status_code == 403
    assert bob.get(f"/api/v1/artists/{a}").status_code == 200  # everybody sees the picture itself
    state = admin_client.get(url).json()
    assert state["source"] is None and state["status"] is None and state["credit"] is None


def test_the_dialog_state_of_a_picture_from_wikimedia(lib, db, net, admin_client):
    run(db, lib)
    a = ids(db)
    state = admin_client.get(f"/api/v1/artists/{a['Alpha']}/image").json()
    assert (state["source"], state["status"], state["locked"]) == ("wikimedia", "found", False)
    assert state["credit"]["license"] == "CC BY-SA 4.0" and state["cover"] == cover_of(db, "Alpha").hash
    none = admin_client.get(f"/api/v1/artists/{a['Zeta']}/image").json()
    assert (none["source"], none["status"], none["reason"]) == (None, "none", "unusable")


# --- starting, switches, jobs --------------------------------------------------------------------


def test_both_connections_are_off_by_default_and_only_the_admin_switches_them(db, admin_client):
    s = admin_client.get("/api/v1/admin/settings").json()
    assert (s["wikimedia_images"], s["wikimedia_images_auto"]) == ("off", "off")
    r = admin_client.patch("/api/v1/admin/settings", json={"wikimedia_images": "on", "wikimedia_images_auto": "on"})
    assert (r.json()["wikimedia_images"], r.json()["wikimedia_images_auto"]) == ("on", "on")
    assert admin_client.patch("/api/v1/admin/settings", json={"wikimedia_images": "maybe"}).status_code == 422
    with db.read() as conn:
        assert not ai.enabled(conn) and ai.auto_on(conn)  # MusicBrainz is still off
        assert not ai.active(conn)


def test_a_run_needs_both_connections_and_goes_on_until_nothing_is_left(lib, db, net, admin_client, monkeypatch):
    monkeypatch.setattr(ai, "BATCH", 3)
    monkeypatch.setattr(
        ai, "run_batch", lambda db_, store, only=None, _o=ai.run_batch: _o(db_, store, 3, only, lambda s: None)
    )
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "off"})
    r = admin_client.post("/api/v1/admin/artist-images/scan", json={})
    assert r.status_code == 400  # nothing runs without the connection to MusicBrainz
    with db.write() as conn:
        update_server_settings(conn, {"musicbrainz_artists": "on"})
    state = admin_client.post("/api/v1/admin/artist-images/scan", json={}).json()
    assert state["running"] and state["pending"] == 8 and state["found"] == 0 and not state["auto"]
    worker = Worker(db, "scan", scan_tasks.make_handlers(db, lib.settings))
    rounds = 0
    while rounds < 6:
        with db.read() as conn:
            if not conn.execute(
                select(func.count()).select_from(jobs).where(jobs.c.type == ai.JOB_TYPE, jobs.c.status == "queued")
            ).scalar_one():
                break
        # a follow-up job waits a second: let it be due
        with db.write() as conn:
            conn.execute(update(jobs).where(jobs.c.type == ai.JOB_TYPE).values(run_after=0))
        worker.run_one()
        rounds += 1
    after = admin_client.get("/api/v1/admin/artist-images").json()
    assert rounds == 3  # 3 + 3 + 2 artists
    assert (after["found"], after["none"], after["pending"], after["running"]) == (2, 6, 0, False)
    with db.read() as conn:
        assert not ai.run_requested(conn)  # done: nothing starts by itself any more


def test_a_full_run_asks_again_for_none_and_failed_and_a_normal_one_for_failed_only(lib, db, net, admin_client):
    net.failing = {MBID["Alpha"]}
    run(db, lib)
    net.failing.clear()
    with db.write() as conn:
        ai.start(conn)  # failed ones are due at once, "none" is not
        assert ai.count_pending(conn) == 1
        ai.start(conn, full=True)
        assert ai.count_pending(conn) == 7
    admin_client.post("/api/v1/admin/artist-images/scan", json={"full": True})
    net.asked.clear()
    run(db, lib)
    assert ("musicbrainz", MBID["Alpha"]) in net.asked
    counts = admin_client.get("/api/v1/admin/artist-images").json()
    assert counts["found"] == 2 and counts["error"] == 0


def test_switching_off_a_connection_forgets_the_run_and_switching_on_the_auto_runs_it(lib, db, net, admin_client):
    with db.write() as conn:
        ai.start(conn)
        conn.execute(jobs.delete())
    assert admin_client.patch("/api/v1/admin/settings", json={"wikimedia_images": "off"}).status_code == 200
    with db.read() as conn:
        assert not ai.run_requested(conn)
    admin_client.patch("/api/v1/admin/settings", json={"wikimedia_images": "on"})
    admin_client.patch("/api/v1/admin/settings", json={"wikimedia_images_auto": "on"})
    with db.read() as conn:
        assert ai.active(conn)
        n = conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == ai.JOB_TYPE)).scalar_one()
    assert n == 1


def test_nothing_is_asked_while_a_connection_is_off_or_nobody_started_it(lib, db, net, settings):
    worker = Worker(db, "scan", scan_tasks.make_handlers(db, settings))
    with db.write() as conn:
        ai.enqueue(conn)  # nobody asked for a run, and the new artists are not automatic
    assert worker.run_one()
    with db.write() as conn:
        update_server_settings(conn, {"wikimedia_images": "off"})
        ai.enqueue(conn, only=ids(db)["Alpha"])
    assert worker.run_one()
    assert net.asked == []
    with db.read() as conn:
        assert conn.execute(select(func.count()).select_from(artist_images)).scalar_one() == 0


def test_the_scheduler_queues_new_artists_only_while_automatic(lib, db, settings):
    scheduler = scan_tasks.ScanScheduler(db, settings)

    def queued():
        with db.read() as conn:
            return conn.execute(select(func.count()).select_from(jobs).where(jobs.c.type == ai.JOB_TYPE)).scalar_one()

    scheduler._periodic()
    assert queued() == 0  # on, but by hand only
    with db.write() as conn:
        update_server_settings(conn, {"wikimedia_images_auto": "on"})
    scheduler._periodic()
    assert queued() == 1
    scheduler._periodic()  # one at a time
    assert queued() == 1


def test_the_automatic_run_goes_on_by_itself_for_new_artists(lib, db, net, settings, monkeypatch):
    with db.write() as conn:
        update_server_settings(conn, {"wikimedia_images_auto": "on"})
        ai.enqueue(conn)
    monkeypatch.setattr(
        ai, "run_batch", lambda db_, store, only=None, _o=ai.run_batch: _o(db_, store, 3, only, lambda s: None)
    )
    worker = Worker(db, "scan", scan_tasks.make_handlers(db, settings))
    assert worker.run_one()
    with db.read() as conn:
        assert ai.count_pending(conn) == 5
        assert (
            conn.execute(
                select(func.count()).select_from(jobs).where(jobs.c.type == ai.JOB_TYPE, jobs.c.status == "queued")
            ).scalar_one()
            == 1
        )  # the next batch is queued


def test_a_rescan_keeps_the_pictures_from_wikimedia_even_a_hidden_one(lib, db, net, admin_client):
    run(db, lib)
    a = ids(db)
    picture = cover_of(db, "Alpha").hash
    other = cover_of(db, "Gamma").hash
    admin_client.post(f"/api/v1/artists/{a['Gamma']}/image", content=cover_bytes((9, 9, 200)))  # hides the one of Gamma
    lib.scan(force=True)  # the scan cleans up the covers nobody uses
    assert lib.covers.exists(picture) and lib.covers.exists(other)
    assert cover_of(db, "Alpha").hash == picture


# --- apps ----------------------------------------------------------------------------------------


def test_subsonic_apps_get_the_picture_and_the_credit_in_the_biography(lib, db, net, app, make_client):
    run(db, lib)
    a = ids(db)
    create_user(db, "alice", USER_PW)
    web = make_client()
    login(web, "alice", USER_PW)
    from fastapi.testclient import TestClient

    sub = Sub(TestClient(app), "alice", new_app_password(web)["password"])
    info = sub.get("getArtistInfo2", {"id": f"ar-{a['Alpha']}"})["artistInfo2"]
    assert info["biography"] == "Foto: Jane Doe, CC BY-SA 4.0, Wikimedia Commons"
    assert sub.get("getArtistInfo2", {"id": f"ar-{a['Beta']}"})["artistInfo2"]["biography"] == ""
    artist = sub.get("getArtist", {"id": f"ar-{a['Alpha']}"})["artist"]
    assert artist["coverArt"] == f"co-{cover_of(db, 'Alpha').hash}"
    with db.write() as conn:
        conn.execute(update(artist_images).where(artist_images.c.artist_id == a["Alpha"]).values(credit_author=None))
        update_server_settings(conn, {"language": "en"})
    en = sub.get("getArtistInfo2", {"id": f"ar-{a['Alpha']}"})["artistInfo2"]["biography"]
    assert en == "Photo: CC BY-SA 4.0, Wikimedia Commons"
