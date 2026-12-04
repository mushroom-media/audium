"""Saving an auto-playlist or mix subscribes to it (no copy): it shows with the user's playlists,
follows audium's playlist, cannot be edited, and stays visible as "not available" when it goes."""

from alembic import command
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text, update

from audium.analysis import autoplaylists
from audium.api.subsonic import ids
from audium.db.migrate import alembic_config, migrate
from audium.db.schema import auto_playlists
from audium.devtools.gen_testlib import generate_db
from tests.conftest import create_user, login
from tests.test_subsonic import Sub, new_app_password

API = "/api/v1"


def _library(settings, db):
    generate_db(settings, 600, seed=3)
    with db.write() as conn:
        autoplaylists.generate(conn)
        conn.execute(update(auto_playlists).values(status="published"))
        return conn.execute(select(auto_playlists).where(auto_playlists.c.track_count > 0)).first()


def _mine(client) -> tuple[list[dict], list[dict]]:
    all_ = client.get(f"{API}/playlists", params={"include": "subscriptions"}).json()
    return [p for p in all_ if p["kind"] != "subscription"], [p for p in all_ if p["kind"] == "subscription"]


def test_saving_subscribes_without_a_copy_and_ending_it_removes_it(settings, db, admin_client):
    auto = _library(settings, db)
    before, _ = _mine(admin_client)
    assert admin_client.put(f"{API}/autoplaylists/{auto.id}/subscription").status_code == 200
    assert admin_client.put(f"{API}/autoplaylists/{auto.id}/subscription").status_code == 200  # twice is once
    own, subs = _mine(admin_client)
    assert own == before  # no copy
    assert [(s["key"], s["auto_id"], s["available"], s["item_count"]) for s in subs] == [
        (auto.key, auto.id, True, auto.track_count)
    ]
    # Without include, the playlists stay as they were (older apps).
    assert all(p["kind"] != "subscription" for p in admin_client.get(f"{API}/playlists").json())
    assert admin_client.delete(f"{API}/autoplaylists/subscriptions/{auto.key}").status_code == 200
    assert _mine(admin_client)[1] == []


def test_a_subscription_follows_the_mix_and_stays_when_it_goes(settings, db, admin_client):
    auto = _library(settings, db)
    admin_client.put(f"{API}/autoplaylists/{auto.id}/subscription")
    with db.write() as conn:
        conn.execute(update(auto_playlists).where(auto_playlists.c.id == auto.id).values(name="Neu", track_count=7))
    (sub,) = _mine(admin_client)[1]
    assert (sub["name"], sub["item_count"]) == ("Neu", 7)
    for gone in ({"status": "dismissed"}, {"track_count": 0}):
        with db.write() as conn:
            conn.execute(update(auto_playlists).where(auto_playlists.c.id == auto.id).values(**gone))
        (sub,) = _mine(admin_client)[1]
        assert (sub["available"], sub["auto_id"]) == (False, None)
        with db.write() as conn:
            conn.execute(
                update(auto_playlists).where(auto_playlists.c.id == auto.id).values(status="published", track_count=7)
            )
    with db.write() as conn:
        conn.execute(auto_playlists.delete().where(auto_playlists.c.id == auto.id))
    (sub,) = _mine(admin_client)[1]
    assert (sub["key"], sub["available"]) == (auto.key, False)
    admin_client.delete(f"{API}/autoplaylists/subscriptions/{auto.key}")
    assert _mine(admin_client)[1] == []


def test_others_cannot_subscribe_to_what_they_cannot_see(settings, db, admin_client, make_client):
    auto = _library(settings, db)
    with db.write() as conn:
        conn.execute(update(auto_playlists).where(auto_playlists.c.id == auto.id).values(access="admin_only"))
    create_user(db, "anna", "anna-password-1")
    anna = make_client()
    login(anna, "anna", "anna-password-1")
    assert anna.put(f"{API}/autoplaylists/{auto.id}/subscription").status_code == 404


def test_subsonic_lists_it_read_only(settings, db, admin_client, app):
    auto = _library(settings, db)
    admin_client.put(f"{API}/autoplaylists/{auto.id}/subscription")
    sub = Sub(TestClient(app), "admin", new_app_password(admin_client)["password"])
    raw_id = ids.make(ids.AUTO, auto.id)
    entry = next(p for p in sub.get("getPlaylists")["playlists"]["playlist"] if p["id"] == raw_id)
    assert entry["owner"] == "audium"
    refused = sub.raw("updatePlaylist", {"playlistId": raw_id, "name": "Mine now"}).json()["subsonic-response"]
    assert refused["status"] == "failed"


# --- migration 0023: saved copies become subscriptions where that is safe ----------------------


def _insert(conn, table: str, values: dict) -> None:
    """A row with the given values; other required columns get 0 (the schema of the old revision)."""
    for _cid, name, _type, notnull, default, pk in conn.execute(text(f"PRAGMA table_info({table})")):
        if notnull and default is None and not pk:
            values.setdefault(name, 0)
    cols = ", ".join(values)
    conn.execute(text(f"INSERT INTO {table} ({cols}) VALUES ({', '.join(':' + k for k in values)})"), values)


def _old_db(tmp_path):
    url = f"sqlite:///{tmp_path / 'old.db'}"
    command.upgrade(alembic_config(url), "0022")
    engine = create_engine(url)
    with engine.begin() as conn:
        _insert(
            conn, "users", {"id": 1, "username": "anna", "display_name": "Anna", "password_hash": "x", "role": "user"}
        )
        conn.execute(
            text(
                "INSERT INTO auto_playlists (id, key, generator, name, name_locked, description, status, access, "
                "track_count, duration_ms, created_at, updated_at) VALUES "
                "(1, 'rule:workout', 'rule', 'Workout', 0, 'Schnell.', 'published', 'all', 5, 0, 1, 1),"
                "(2, 'rule:party', 'rule', 'Party', 0, NULL, 'published', 'admin_only', 5, 0, 1, 1)"
            )
        )
        playlists = [
            (10, "Workout", "Schnell."),  # matches, untouched: becomes a subscription
            (11, "Workout", "Schnell."),  # matches, but a track was added by hand: stays
            (12, "Gibt es nicht", None),  # no auto-playlist of that name: stays
            (13, "Party", None),  # anna may not see it: stays
            (14, "Workout", "Schnell."),  # tracks removed or moved since (version 3): stays
        ]
        for pid, name, desc in playlists:
            conn.execute(
                text(
                    "INSERT INTO playlists (id, owner_id, name, description, visibility, kind, version, item_count, "
                    "duration_ms, created_at, updated_at) VALUES (:id, 1, :n, :d, 'private', 'frozen_auto', :v, 0, 0, 5, 5)"
                ),
                {"id": pid, "n": name, "d": desc, "v": 3 if pid == 14 else 2},
            )
    engine.dispose()
    return url


def test_migration_turns_untouched_copies_into_subscriptions(tmp_path):
    url = _old_db(tmp_path)
    engine = create_engine(url)
    # A hand-added item in playlist 11 (auto = 0); it needs a track and a library root.
    with engine.begin() as conn:
        _insert(conn, "library_roots", {"id": 1, "path": "/m", "status": "online"})
        _insert(conn, "tracks", {"id": 1, "root_id": 1, "rel_path": "a.mp3", "title": "A"})
        conn.execute(
            text("INSERT INTO playlist_items (playlist_id, track_id, position, added_at, auto) VALUES (11, 1, 1, 1, 0)")
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert list((tmp_path / "backups").iterdir())  # a copy was made before
    engine = create_engine(url)
    with engine.connect() as conn:
        subs = conn.execute(text("SELECT user_id, key, name FROM auto_playlist_subscriptions")).all()
        left = sorted(r[0] for r in conn.execute(text("SELECT id FROM playlists")))
    engine.dispose()
    assert subs == [(1, "rule:workout", "Workout")]
    assert left == [11, 12, 13, 14]


def test_migration_on_an_empty_database(tmp_path):
    url = f"sqlite:///{tmp_path / 'empty.db'}"
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM auto_playlist_subscriptions")).scalar() == 0
    engine.dispose()


def test_a_saved_copy_is_at_version_2_until_it_changes(settings, db, admin_client):
    """What migration 0023 relies on: a copy is made at version 1, its tracks raise it once."""
    auto = _library(settings, db)
    copy = admin_client.post(f"{API}/autoplaylists/{auto.id}/freeze", json={}).json()
    assert admin_client.get(f"{API}/playlists/{copy['id']}").json()["version"] == 2
    first = admin_client.get(f"{API}/playlists/{copy['id']}/items", params={"limit": 1}).json()["items"][0]
    admin_client.post(f"{API}/playlists/{copy['id']}/items/remove", json={"item_ids": [first["item_id"]]})
    assert admin_client.get(f"{API}/playlists/{copy['id']}").json()["version"] > 2
