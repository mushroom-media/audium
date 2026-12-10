"""The admin's cover for a generated playlist (auto-playlists, charts; not mixes): for every user, in
every language, in the web API and the Subsonic API, and it stays when the playlist is made anew."""

import pytest
from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, insert, inspect, select, text, update

from audium.analysis import autoplaylists
from audium.api.subsonic import ids
from audium.db.migrate import alembic_config, migrate
from audium.db.schema import auto_playlist_custom_covers, auto_playlists, covers
from audium.devtools.gen_testlib import generate_db
from audium.scanner.covers import CoverStore
from audium.util import now_ms
from tests.conftest import USER_PW, cover_bytes, create_user, login, tags
from tests.test_subsonic import Sub, new_app_password

API = "/api/v1"


@pytest.fixture
def store(settings):
    return CoverStore(settings.covers_dir)


@pytest.fixture
def auto(settings, db, store):
    """A published decade playlist of the synthetic library: its generated covers differ by language."""
    generate_db(settings, 600, seed=3)
    with db.write() as conn:
        autoplaylists.generate(conn, store)
        conn.execute(update(auto_playlists).values(status="published"))
        return conn.execute(
            select(auto_playlists).where(auto_playlists.c.key.startswith("decade:"), auto_playlists.c.track_count > 0)
        ).first()


@pytest.fixture
def user_client(db, make_client):
    create_user(db, "anna", USER_PW)
    c = make_client()
    login(c, "anna", USER_PW)
    return c


def _row(db, auto_id):
    with db.read() as conn:
        return conn.execute(select(auto_playlists).where(auto_playlists.c.id == auto_id)).one()


def _upload(client, auto_id, color=(250, 0, 0), **params):
    return client.post(f"{API}/admin/autoplaylists/{auto_id}/cover", params=params, content=cover_bytes(color))


def test_the_admins_cover_is_shown_to_everybody_in_every_language(db, auto, admin_client, user_client, app, store):
    assert auto.cover_hash != auto.cover_hash_en
    r = _upload(admin_client, auto.id)
    assert r.status_code == 200, r.text
    mine = r.json()
    assert (mine["custom_cover"], mine["cover_preset"], mine["cover_changeable"]) == (True, None, True)
    custom = mine["cover"]
    assert custom not in (auto.cover_hash, auto.cover_hash_en) and store.exists(custom)

    for lang in ("de", "en"):
        user_client.patch(f"{API}/auth/me/settings", json={"language": lang})
        seen = user_client.get(f"{API}/autoplaylists/{auto.id}").json()
        assert seen["cover"] == custom
        # Users see the cover, not who set it or how
        assert seen["custom_cover"] is None and seen["cover_changeable"] is None
        listed = user_client.get(f"{API}/autoplaylists").json()
        assert [a["cover"] for a in listed if a["id"] == auto.id] == [custom]

    # A saved auto-playlist with the user's playlists, and the Subsonic apps
    user_client.put(f"{API}/autoplaylists/{auto.id}/subscription")
    subs = [p for p in user_client.get(f"{API}/playlists", params={"include": "subscriptions"}).json()]
    assert [p["cover"] for p in subs if p.get("key") == auto.key] == [custom]
    sub = Sub(TestClient(app), "anna", new_app_password(user_client)["password"])
    raw_id = ids.make(ids.AUTO, auto.id)
    entry = next(p for p in sub.get("getPlaylists")["playlists"]["playlist"] if p["id"] == raw_id)
    assert entry["coverArt"] == ids.cover(custom)
    image = sub.raw("getCoverArt", {"id": raw_id})
    assert image.status_code == 200 and image.headers["content-type"].startswith("image/")


def test_it_stays_when_the_playlist_is_made_anew_or_comes_back(db, auto, admin_client, store):
    custom = _upload(admin_client, auto.id).json()["cover"]
    with db.write() as conn:
        # A new design of the generated covers, new tracks: the generator writes its covers again
        conn.execute(
            update(auto_playlists).where(auto_playlists.c.id == auto.id).values(cover_hash="x", cover_hash_en="y")
        )
        autoplaylists.generate(conn, store)
    assert admin_client.get(f"{API}/autoplaylists/{auto.id}").json()["cover"] == custom
    # Gone (the decade no longer qualified) and made again: a new row with the same key
    with db.write() as conn:
        conn.execute(auto_playlists.delete().where(auto_playlists.c.id == auto.id))
        autoplaylists.generate(conn, store)
        back = conn.execute(select(auto_playlists).where(auto_playlists.c.key == auto.key)).one()
    assert back.id != auto.id
    assert admin_client.get(f"{API}/autoplaylists/{back.id}").json()["cover"] == custom


def test_reset_brings_the_generated_cover_back(db, auto, admin_client):
    _upload(admin_client, auto.id)
    _upload(admin_client, auto.id, color=(0, 250, 0))  # replacing it keeps one cover per playlist
    with db.read() as conn:
        assert len(conn.execute(select(auto_playlist_custom_covers)).all()) == 1
    admin_client.patch(f"{API}/auth/me/settings", json={"language": "en"})
    r = admin_client.delete(f"{API}/admin/autoplaylists/{auto.id}/cover")
    assert r.status_code == 200
    assert (r.json()["cover"], r.json()["custom_cover"]) == (_row(db, auto.id).cover_hash_en, False)
    # Nothing set: nothing to reset, no error
    assert admin_client.delete(f"{API}/admin/autoplaylists/{auto.id}/cover").json()["custom_cover"] is False


def test_a_built_in_design_is_remembered_for_the_picker(auto, admin_client):
    r = _upload(admin_client, auto.id, preset=3)
    assert (r.json()["custom_cover"], r.json()["cover_preset"]) == (True, 3)
    assert _upload(admin_client, auto.id, preset=26).status_code == 422
    assert _upload(admin_client, auto.id, preset=0).status_code == 422
    # An own image afterwards: no design chosen any more
    assert _upload(admin_client, auto.id, color=(1, 2, 3)).json()["cover_preset"] is None


def test_only_admins_can_set_or_reset_it(db, auto, admin_client, user_client):
    assert _upload(user_client, auto.id).status_code == 403
    custom = _upload(admin_client, auto.id).json()["cover"]
    assert user_client.delete(f"{API}/admin/autoplaylists/{auto.id}/cover").status_code == 403
    assert user_client.get(f"{API}/autoplaylists/{auto.id}").json()["cover"] == custom


def test_mixes_keep_their_generated_cover(db, auto, admin_client):
    with db.write() as conn:
        mix_id = conn.execute(
            insert(auto_playlists).values(
                key="listmix:party:2026-50",
                generator="listmix",
                name="Mix",
                status="published",
                access="all",
                cover_hash=auto.cover_hash,
                created_at=1,
                updated_at=1,
            )
        ).inserted_primary_key[0]
    assert admin_client.get(f"{API}/autoplaylists/{mix_id}").json()["cover_changeable"] is False
    r = _upload(admin_client, mix_id)
    assert r.status_code == 400 and r.json()["error"]["message"].startswith("mixes are made anew")
    with db.read() as conn:
        assert conn.execute(select(auto_playlist_custom_covers)).all() == []


def test_broken_images_and_unknown_playlists_are_refused(db, auto, admin_client):
    r = admin_client.post(f"{API}/admin/autoplaylists/{auto.id}/cover", content=b"not an image")
    assert r.status_code == 400 and r.json()["error"]["message"] == "not a readable image"
    r = admin_client.post(f"{API}/admin/autoplaylists/{auto.id}/cover", content=b"x" * 10_000_001)
    assert r.status_code == 400 and "smaller than 10 MB" in r.json()["error"]["message"]
    assert _upload(admin_client, 99999).status_code == 404
    assert admin_client.delete(f"{API}/admin/autoplaylists/99999/cover").status_code == 404


def test_deleting_an_own_rule_playlist_drops_its_cover(db, auto, admin_client):
    rule = {"match": "all", "conditions": [{"field": "year", "op": ">=", "value": 1900}]}
    created = admin_client.post(f"{API}/admin/autoplaylists", json={"name": "Alles", "rule": rule, "access": "all"})
    assert created.status_code == 201, created.text
    own = created.json()["id"]
    assert _upload(admin_client, own).status_code == 200
    assert admin_client.delete(f"{API}/admin/autoplaylists/{own}").status_code == 200
    with db.read() as conn:
        assert conn.execute(select(auto_playlist_custom_covers)).all() == []


def test_a_full_scan_keeps_the_image(library, db, admin_client):
    library.add("Band/Record/01.mp3", tags("A", artist="Band", album="Record"))
    library.scan()
    with db.write() as conn:
        ts = now_ms()
        auto_id = conn.execute(
            insert(auto_playlists).values(
                key="rule:workout",
                generator="rule",
                name="Workout",
                status="published",
                access="all",
                created_at=ts,
                updated_at=ts,
            )
        ).inserted_primary_key[0]
    custom = _upload(admin_client, auto_id).json()["cover"]
    library.scan(force=True)  # drops covers nothing uses any more
    with db.read() as conn:
        assert conn.execute(select(covers.c.id).where(covers.c.hash == custom)).first() is not None
    assert library.covers.exists(custom)
    assert admin_client.get(f"{API}/autoplaylists/{auto_id}").json()["cover"] == custom


# --- migration 0026 -----------------------------------------------------------------------------


def test_migration_from_an_empty_database(tmp_path):
    url = f"sqlite:///{tmp_path / 'fresh.db'}"
    migrate(url)
    assert "auto_playlist_custom_covers" in inspect(create_engine(url)).get_table_names()


def test_migration_from_0025_keeps_the_generated_covers(tmp_path):
    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0025")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO auto_playlists (id, key, generator, name, name_locked, status, access, track_count, "
                "duration_ms, cover_hash, cover_hash_en, created_at, updated_at) "
                "VALUES (1, 'decade:1990', 'tag', '90er', 0, 'published', 'all', 0, 0, 'de', 'en', 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT cover_hash, cover_hash_en FROM auto_playlists")).one() == ("de", "en")
        assert conn.execute(text("SELECT count(*) FROM auto_playlist_custom_covers")).scalar() == 0
    engine.dispose()
    assert list((tmp_path / "backups").glob("*.db"))  # a copy before the migration
    command.downgrade(alembic_config(url), "0025")
    assert "auto_playlist_custom_covers" not in inspect(create_engine(url)).get_table_names()
