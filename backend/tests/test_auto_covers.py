import io

import pytest
from PIL import Image
from sqlalchemy import select, update

from audium.analysis import auto_covers, autoplaylists
from audium.db.schema import auto_playlist_covers, auto_playlists
from audium.devtools.gen_testlib import generate_db
from audium.scanner.covers import CoverStore

# One playlist of every kind (key, generator, German name, English name).
KINDS = {
    "mood": ("rule:workout", "rule", "Workout", "Workout"),
    "mix": ("cluster:3", "cluster", "Ruhig & akustisch", "Calm & acoustic"),
    "sound": ("sound:5", "sound", "Klingt wie Massive Attack", "Sounds like Massive Attack"),
    "custom": ("custom:1", "custom", "Meine Lieblinge", None),
    "genre": ("genre:jazz", "tag", "Jazz", "Jazz"),
    "style": ("style:techno", "sound", "Techno", "Techno"),
    "decade": ("decade:1980", "tag", "Die 80er", "The 80s"),
    "genre-decade": ("genre-decade:rock:1990", "tag", "Rock der 90er", "Rock of the 90s"),
    "other": ("never-heard:1", "never", "Noch nie gehört: Jazz", "Never heard: Jazz"),
}


def _img(png: bytes) -> Image.Image:
    return Image.open(io.BytesIO(png)).convert("RGB")


def test_every_kind_has_its_kicker_in_both_languages():
    for kind, (key, generator, name, name_en) in KINDS.items():
        de = auto_covers.spec(key, generator, name, "de")
        en = auto_covers.spec(key, generator, name_en or name, "en")
        assert de.kind == en.kind == kind
        assert de.kicker and en.kicker
    assert auto_covers.spec("rule:x", "rule", "X", "de").kicker == "Stimmung"
    assert auto_covers.spec("rule:x", "rule", "X", "en").kicker == "Mood"
    assert auto_covers.spec("chart:nr1-de-1970s", "chart", "X", "de") is None  # chart_covers.py


def test_decades_show_the_decade_large_and_the_genre_under_it():
    d = auto_covers.spec("decade:1980", "tag", "Die 80er", "de")
    assert (d.decade, d.genre) == ("80er", None)
    gd = auto_covers.spec("genre-decade:rock:1990", "tag", "Rock der 90er", "de")
    assert (gd.decade, gd.genre) == ("90er", "Rock")
    en = auto_covers.spec("genre-decade:rock:1990", "tag", "Rock of the 90s", "en")
    assert (en.decade, en.genre) == ("90s", "Rock")
    assert auto_covers.spec("decade:2000", "tag", "Die 2000er", "de").decade == "2000er"
    # no English name yet: the German one, still split into genre and decade
    assert auto_covers.spec("genre-decade:rock:1990", "tag", "Rock der 90er", "en").genre == "Rock"


def test_one_cover_per_kind_stable_and_each_kind_looks_its_own():
    pngs = {}
    for kind, (key, generator, name, _en) in KINDS.items():
        s = auto_covers.spec(key, generator, name, "de")
        color = "#3a6ea5" if kind in ("genre", "style", "genre-decade") else None
        png = auto_covers.render(key, s, color)
        assert png == auto_covers.render(key, s, color)  # the same input, the same bytes
        assert _img(png).size == (600, 600)
        pngs[kind] = png
    assert len(set(pngs.values())) == len(KINDS)
    # The motif differs from kind to kind, not only the text: the bottom right corner, where no
    # text is, already tells mood, mix, sound and custom apart.
    corners = {k: _img(pngs[k]).crop((420, 420, 600, 600)).tobytes() for k in ("mood", "mix", "sound", "custom")}
    assert len(set(corners.values())) == 4


def test_a_new_name_makes_a_new_cover_the_tracks_do_not():
    a = auto_covers.spec("rule:workout", "rule", "Workout", "de")
    b = auto_covers.spec("rule:workout", "rule", "Training", "de")
    assert auto_covers.fingerprint(a) != auto_covers.fingerprint(b)
    assert auto_covers.fingerprint(a) == auto_covers.fingerprint(
        auto_covers.spec("rule:workout", "rule", "Workout", "de")
    )


def test_genre_covers_keep_the_colour_of_their_albums():
    s = auto_covers.spec("genre:jazz", "tag", "Jazz", "de")
    blue = _img(auto_covers.render("genre:jazz", s, "#2050c0")).resize((1, 1)).getpixel((0, 0))
    red = _img(auto_covers.render("genre:jazz", s, "#c02020")).resize((1, 1)).getpixel((0, 0))
    assert blue[2] > blue[0] and red[0] > red[2]


# --- made, stored and handed out ---------------------------------------------------------------


@pytest.fixture
def store(settings):
    return CoverStore(settings.covers_dir)


@pytest.fixture
def generated(settings, db, store):
    generate_db(settings, 800, seed=5)
    with db.write() as conn:
        autoplaylists.generate(conn, store)
    return store


def _some(db, prefix: str = ""):
    """An auto-playlist of the synthetic library with a cover of its own (a genre or a decade)."""
    return next(
        r
        for r in _autos(db)
        if auto_covers.kind_of(r.key, r.generator) and r.status == "published" and r.key.startswith(prefix)
    )


def _autos(db):
    with db.read() as conn:
        return conn.execute(select(auto_playlists).where(auto_playlists.c.status != "dismissed")).all()


def test_every_auto_playlist_gets_its_own_cover_in_both_languages(db, generated):
    rows = [r for r in _autos(db) if auto_covers.kind_of(r.key, r.generator)]
    assert rows
    with db.read() as conn:
        saved = {r.key: r.hash for r in conn.execute(select(auto_playlist_covers))}
    for r in rows:
        de = next(h for k, h in saved.items() if k.startswith(f"{r.key}@de:"))
        en = next(h for k, h in saved.items() if k.startswith(f"{r.key}@en:"))
        assert (r.cover_hash, r.cover_hash_en) == (de, en)
        assert generated.exists(de) and generated.exists(en)
    # the old genre collages (stored by bare key) are gone
    assert not [k for k in saved if "@" not in k]


def test_covers_are_made_once_and_again_only_for_a_new_name(db, generated):
    with db.write() as conn:
        assert auto_covers.refresh(conn, generated) == 0  # nothing missing: nothing made
        row = conn.execute(select(auto_playlists).where(auto_playlists.c.key == _some(db).key)).first()
        before = row.cover_hash
        conn.execute(update(auto_playlists).where(auto_playlists.c.id == row.id).values(name="Ganz neu"))
        assert auto_covers.refresh(conn, generated) == 1  # the German one; the English name stayed
        after = conn.execute(select(auto_playlists.c.cover_hash).where(auto_playlists.c.id == row.id)).scalar()
    assert after != before


def test_a_missing_cover_file_is_made_again(db, generated, settings):
    row = _some(db)
    for size in (64, 256, 600):
        generated.path(row.cover_hash, size).unlink(missing_ok=True)
    fresh = CoverStore(settings.covers_dir)  # a new process: the store's memory of made images is empty
    with db.write() as conn:
        assert auto_covers.refresh(conn, fresh) >= 1
    assert fresh.exists(next(r for r in _autos(db) if r.id == row.id).cover_hash)


def test_api_and_subsonic_show_the_cover_in_the_users_language(db, generated, admin_client, app):
    from fastapi.testclient import TestClient

    from audium.api.subsonic import ids
    from tests.test_subsonic import Sub, new_app_password

    row = _some(db, "decade:")  # "Jahrzehnt" / "Decade": the two covers differ
    assert row.cover_hash != row.cover_hash_en
    assert admin_client.get(f"/api/v1/autoplaylists/{row.id}").json()["cover"] in (row.cover_hash, row.cover_hash_en)
    admin_client.patch("/api/v1/auth/me/settings", json={"language": "en"})
    assert admin_client.get(f"/api/v1/autoplaylists/{row.id}").json()["cover"] == row.cover_hash_en
    admin_client.patch("/api/v1/auth/me/settings", json={"language": "de"})
    assert admin_client.get(f"/api/v1/autoplaylists/{row.id}").json()["cover"] == row.cover_hash
    assert admin_client.get(f"/api/v1/covers/{row.cover_hash}/256").status_code == 200
    sub = Sub(TestClient(app), "admin", new_app_password(admin_client)["password"])
    entry = next(p for p in sub.get("getPlaylists")["playlists"]["playlist"] if p["id"] == ids.make(ids.AUTO, row.id))
    assert entry["coverArt"] in (ids.cover(row.cover_hash), ids.cover(row.cover_hash_en))
