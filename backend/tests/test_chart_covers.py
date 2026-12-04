import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select

from audium.analysis import autoplaylists, chart_covers, charts, genre_covers
from audium.api.subsonic import ids
from audium.db.schema import auto_playlist_covers, auto_playlist_items, auto_playlists, covers, tracks
from audium.devtools.gen_testlib import generate_db
from audium.scanner.covers import CoverStore
from tests.test_subsonic import Sub, new_app_password


def _chart(chart_id: str, name: str = "Liste", name_en: str | None = None) -> charts.ChartList:
    return charts.ChartList(
        id=chart_id,
        name=name,
        name_en=name_en or name,
        description=None,
        description_en=None,
        source="",
        license="",
        url=None,
        entries=[],
        min_found=10,
    )


def _img(png: bytes) -> Image.Image:
    return Image.open(io.BytesIO(png)).convert("RGB")


# --- what the cover says ----------------------------------------------------------------------


def test_label_of_a_number_one_list_names_country_and_decade():
    chart = _chart("nr1-de-1970s")
    de, en = chart_covers.label(chart, "de"), chart_covers.label(chart, "en")
    assert (de.kicker, de.title, de.subtitle, de.country) == ("Nr.1 Hits", "70er", "Deutschland", "de")
    assert (en.kicker, en.title, en.subtitle) == ("No.1 Hits", "70s", "Germany")
    # The turn of a century keeps it: "2000er", never "00er".
    assert chart_covers.label(_chart("nr1-us-2000s"), "de").title == "2000er"
    assert chart_covers.label(_chart("nr1-us-2000s"), "en").title == "2000s"
    assert chart_covers.label(_chart("nr1-us-2010s"), "de").title == "10er"
    # A single year shows the year; a country without colours of its own still gets its code.
    year = chart_covers.label(_chart("nr1-at-1975"), "en")
    assert (year.title, year.subtitle, year.period) == ("1975", "Austria", 1975)
    other = chart_covers.label(_chart("nr1-xx-1980s"), "de")
    assert (other.subtitle, other.country) == ("XX", None)


def test_label_of_other_lists_puts_what_tells_them_apart_large():
    chart = _chart("grammy-song", "Grammy: Song des Jahres", "Grammy: Song of the Year")
    de, en = chart_covers.label(chart, "de"), chart_covers.label(chart, "en")
    assert (de.kicker, de.title) == ("Grammy", "Song des Jahres")
    assert (en.kicker, en.title) == ("Grammy", "Song of the Year")
    plain = chart_covers.label(_chart("best", "Die besten Songs"), "de")
    assert (plain.kicker, plain.title, plain.subtitle, plain.period) == (None, "Die besten Songs", None, None)


def test_fingerprint_follows_text_and_design(monkeypatch):
    chart = _chart("nr1-de-1970s")
    key = chart_covers.cover_key("chart:nr1-de-1970s", chart, "de")
    assert key.startswith("chart:nr1-de-1970s@de:")
    assert key != chart_covers.cover_key("chart:nr1-de-1970s", chart, "en")
    monkeypatch.setattr(chart_covers, "DESIGN", chart_covers.DESIGN + 1)
    assert key != chart_covers.cover_key("chart:nr1-de-1970s", chart, "de")


# --- how it looks -----------------------------------------------------------------------------


def test_render_is_stable_and_differs_per_country_decade_and_language():
    def png(chart_id, lang="de", name="Liste"):
        return chart_covers.render(chart_id, chart_covers.label(_chart(chart_id, name), lang))

    de70 = png("nr1-de-1970s")
    assert de70 == png("nr1-de-1970s")
    assert _img(de70).size == (chart_covers.SIZE, chart_covers.SIZE)
    assert len({de70, png("nr1-de-1980s"), png("nr1-us-1970s"), png("nr1-de-1970s", "en")}) == 4
    # Also as a 64 px tile: other countries have clearly other colours.
    tiles = [_img(png(f"nr1-{cc}-1970s")).resize((64, 64)).getpixel((32, 20)) for cc in ("de", "fr", "it", "us")]
    for i, a in enumerate(tiles):
        for b in tiles[i + 1 :]:
            assert sum(abs(x - y) for x, y in zip(a, b, strict=True)) > 40
    # Lists without a country render too, wrapped long titles included.
    award = png("grammy-x", name="Grammy: Ein sehr langer Name für eine Auszeichnung mit vielen Wörtern")
    assert _img(award).size == (chart_covers.SIZE, chart_covers.SIZE)


def _near(a: tuple, b: tuple) -> bool:
    return all(abs(x - y) <= 4 for x, y in zip(a, b, strict=True))


def _cover(cc: str) -> Image.Image:
    return _img(chart_covers.render(f"nr1-{cc}-1990s", chart_covers.label(_chart(f"nr1-{cc}-1990s"), "de")))


def test_the_flag_sits_small_in_the_top_right_corner():
    x0 = chart_covers.SIZE - chart_covers._MARGIN - chart_covers._FLAG_W
    y0 = chart_covers._MARGIN
    cx, h = x0 + chart_covers._FLAG_W // 2, chart_covers._FLAG_H
    de = _cover("de")  # black, red, gold from top to bottom, from flag-icons
    assert _near(de.getpixel((cx, y0 + h // 6)), (0, 0, 0))
    assert _near(de.getpixel((cx, y0 + h * 5 // 6)), (255, 206, 0))
    fr = _cover("fr")  # blue, white, red from left to right
    blue, red = fr.getpixel((x0 + 15, y0 + h // 2)), fr.getpixel((x0 + chart_covers._FLAG_W - 15, y0 + h // 2))
    assert blue[2] > 100 > blue[0] and red[0] > 200 > red[2]
    # No band any more: the bottom is the plain gradient, without a flag's colours.
    bottom = de.crop((0, chart_covers.SIZE - 60, chart_covers.SIZE, chart_covers.SIZE))
    flag_colours = [(0, 0, 0), (255, 206, 0), (221, 0, 0)]
    assert not any(_near(px, c) for _n, px in bottom.getcolors(1 << 16) for c in flag_colours)


def test_a_list_without_a_country_has_no_flag():
    award = _img(chart_covers.render("grammy-x", chart_covers.label(_chart("grammy-x", "Grammy: Song"), "de")))
    corner = award.crop((chart_covers.SIZE - 160, 30, chart_covers.SIZE - 30, 140))
    reds = [px for _n, px in corner.getcolors(1 << 16) if px[0] > 200 and px[1] < 60]
    assert not reds  # only the gradient there


def test_every_country_gets_a_flag_without_code_for_it():
    # Also one audium has no name or colour for (Sweden): its code and its flag.
    se = chart_covers.label(_chart("nr1-se-1970s"), "de")
    assert (se.country, se.subtitle) == ("se", "SE")
    img = _cover("se")
    assert img.getpixel((chart_covers.SIZE - chart_covers._MARGIN - 10, chart_covers._MARGIN + 10))[2] > 100  # blue
    # Every country of the shipped lists has its flag (uk is "gb" in flag-icons).
    codes = {m.group(1) for c in charts.load() if (m := chart_covers._NR1.match(c.id))}
    assert codes and all(chart_covers.flag_path(cc) for cc in codes)
    assert chart_covers.flag_path("uk").name == "gb.png"
    assert (chart_covers.FLAGS_DIR / "LICENSE").read_text().startswith("The MIT License")


# --- made, stored and handed out ---------------------------------------------------------------


@pytest.fixture
def store(settings):
    return CoverStore(settings.covers_dir)


@pytest.fixture
def lists(settings, db, tmp_path, monkeypatch):
    """A synthetic library and two lists it has enough of: a country's decade and an award."""
    generate_db(settings, 600, seed=11)
    with db.read() as conn:
        rows = conn.execute(select(tracks.c.title, tracks.c.artist_name).order_by(tracks.c.id).limit(12)).all()
    entries = [{"artist": r.artist_name, "title": r.title} for r in rows]
    folder = tmp_path / "lists"
    folder.mkdir()
    (folder / "nr1-de-1970s.json").write_text(
        json.dumps({"id": "nr1-de-1970s", "name": "Nr.1 Hits Deutschland: 70er", "entries": entries})
    )
    award = {"id": "award", "name": "Preis: Lied des Jahres", "name_en": "Prize: Song of the Year", "entries": entries}
    (folder / "award.json").write_text(json.dumps(award))
    monkeypatch.setattr(charts, "LISTS_DIR", folder)
    return folder


def _charts(db) -> dict:
    with db.read() as conn:
        return {r.key: r for r in conn.execute(select(auto_playlists).where(auto_playlists.c.generator == "chart"))}


def test_every_chart_playlist_gets_a_cover_per_language(lists, db, store):
    stats = autoplaylists.generate_in(db, store)
    rows = _charts(db)
    assert set(rows) == {"chart:nr1-de-1970s", "chart:award"}
    assert stats["covers"] >= 4
    with db.read() as conn:
        album_covers = set(conn.execute(select(covers.c.hash)).scalars())
        saved = dict(conn.execute(select(auto_playlist_covers.c.key, auto_playlist_covers.c.hash)).all())
        assert chart_covers.stored(conn, "chart:gone") == (None, None)
    hashes = set()
    for key, row in rows.items():
        assert row.cover_hash and row.cover_hash_en and row.cover_hash != row.cover_hash_en
        assert store.exists(row.cover_hash) and store.exists(row.cover_hash_en)
        assert {row.cover_hash, row.cover_hash_en}.isdisjoint(album_covers)
        assert saved[next(k for k in saved if k.startswith(f"{key}@de:"))] == row.cover_hash
        hashes |= {row.cover_hash, row.cover_hash_en}
    assert len(hashes) == 4
    # Genre playlists keep their own covers next to the chart covers.
    with db.read() as conn:
        genre = conn.execute(select(auto_playlists).where(auto_playlists.c.key.like("family:%"))).first()
        assert genre.cover_hash == genre_covers.stored(conn, genre.key) and genre.cover_hash_en is None


def test_chart_covers_stay_and_are_made_again_when_needed(lists, db, store):
    autoplaylists.generate_in(db, store)
    before = _charts(db)
    assert autoplaylists.generate_in(db, store)["covers"] == 0
    assert {k: (r.cover_hash, r.cover_hash_en) for k, r in _charts(db).items()} == {
        k: (r.cover_hash, r.cover_hash_en) for k, r in before.items()
    }

    # Taking a track out does not swap in the first track's cover.
    row = before["chart:nr1-de-1970s"]
    with db.write() as conn:
        first = conn.execute(
            select(auto_playlist_items.c.track_id)
            .where(auto_playlist_items.c.auto_playlist_id == row.id)
            .order_by(auto_playlist_items.c.rank)
        ).first()[0]
        assert autoplaylists.exclude(conn, row.id, first) >= 1
    assert _charts(db)["chart:nr1-de-1970s"].cover_hash == row.cover_hash

    # A cover whose files are gone is made again (in one transaction too).
    store.delete(row.cover_hash_en)
    with db.write() as conn:
        assert autoplaylists.generate(conn, store)["covers"] == 1
    assert store.exists(_charts(db)["chart:nr1-de-1970s"].cover_hash_en)

    # A new name for the list: a new cover, the old one is no longer kept.
    award = json.loads((lists / "award.json").read_text())
    award["name"] = "Preis: Album des Jahres"
    (lists / "award.json").write_text(json.dumps(award))
    old = before["chart:award"]
    autoplaylists.generate_in(db, store)
    new = _charts(db)["chart:award"]
    assert new.cover_hash != old.cover_hash and new.cover_hash_en == old.cover_hash_en
    with db.read() as conn:
        keys = list(
            conn.execute(
                select(auto_playlist_covers.c.key).where(auto_playlist_covers.c.key.like("chart:award@%"))
            ).scalars()
        )
    assert len(keys) == 2


def test_api_and_subsonic_show_the_cover_in_the_users_language(lists, db, store, admin_client, app):
    autoplaylists.generate_in(db, store)
    row = _charts(db)["chart:nr1-de-1970s"]
    sub = Sub(TestClient(app), "admin", new_app_password(admin_client)["password"])
    auto_id = ids.make(ids.AUTO, row.id)
    for lang, digest in (("de", row.cover_hash), ("en", row.cover_hash_en)):
        assert admin_client.patch("/api/v1/auth/me/settings", json={"language": lang}).status_code == 200
        assert admin_client.get(f"/api/v1/autoplaylists/{row.id}").json()["cover"] == digest
        listed = {a["id"]: a["cover"] for a in admin_client.get("/api/v1/autoplaylists").json()}
        assert listed[row.id] == digest
        assert admin_client.get(f"/api/v1/covers/{digest}/64").status_code == 200
        entry = next(p for p in sub.get("getPlaylists")["playlists"]["playlist"] if p["id"] == auto_id)
        assert entry["coverArt"] == ids.cover(digest)
        r = sub.raw("getCoverArt", {"id": auto_id, "size": 256}, headers={"Accept": "image/webp"})
        assert r.status_code == 200 and r.content == store.path(digest, 256).read_bytes()


def test_the_font_has_umlauts_and_falls_back_without_it(monkeypatch):
    # The image installs DejaVu (Dockerfile): "Ö", "ü" and "ß" get real glyphs, not the empty box
    # that stands for a missing one.
    font = chart_covers._font(80)
    assert getattr(font, "path", None) in chart_covers.FONT_PATHS
    missing = font.getmask("￿").getbbox()
    for ch in "ÖüßÄ":
        assert font.getmask(ch).getbbox() != missing
    # Without the font file audium still makes covers, with Pillow's own font.
    monkeypatch.setattr(chart_covers, "FONT_PATHS", ("/nonexistent/font.ttf",))
    chart_covers._font.cache_clear()
    try:
        assert getattr(chart_covers._font(80), "path", None) not in chart_covers.FONT_PATHS
        chart = _chart("nr1-at-1970s")
        assert _img(chart_covers.render(chart.id, chart_covers.label(chart, "de"))).size == (600, 600)
    finally:
        chart_covers._font.cache_clear()


def test_stored_takes_the_newest_cover_per_language_of_exactly_that_playlist(db):
    rows = [
        ("chart:a@de:old", "h-old", 1),
        ("chart:a@de:new", "h-de", 2),
        ("chart:a@en:x", "h-en", 1),
        ("chart:ab@de:y", "h-other", 3),  # another playlist whose key starts the same
        ("chart:a_b@en:z", "h-wild", 3),
        ("chart:aXb@de:w", "h-x", 9),  # "_" is a LIKE wildcard: "chart:a_b" must not find this one
    ]
    with db.write() as conn:
        for key, digest, ts in rows:
            conn.execute(auto_playlist_covers.insert().values(key=key, hash=digest, created_at=ts))
        assert chart_covers.stored(conn, "chart:a") == ("h-de", "h-en")
        assert chart_covers.stored(conn, "chart:ab") == ("h-other", None)
        assert chart_covers.stored(conn, "chart:a_b") == (None, "h-wild")
        assert chart_covers.stored(conn, "chart:aXb") == ("h-x", None)
