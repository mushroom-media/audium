"""Demo mode (AUDIUM_DEMO=true): one shared read-only account, no admin, nothing stored."""

import re

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from audium import cli
from audium.analysis.similarity import VectorIndex
from audium.db.schema import (
    app_passwords,
    favorites,
    login_attempts,
    play_history,
    playlists,
    sessions,
    tracks,
    users,
)
from audium.main import create_app
from audium.services import auth as auth_service
from audium.services import demo
from tests.conftest import ADMIN_PW, create_user, login, tags
from tests.test_subsonic import Sub, error_code, ok

DEMO_PW = "demo"


@pytest.fixture
def demo_settings(settings):
    return settings.model_copy(update={"demo": True})


@pytest.fixture
def demo_app(demo_settings, db):
    api = create_app(demo_settings, db)
    api.state.vectors = VectorIndex()
    return api


@pytest.fixture
def anon(demo_app):
    with TestClient(demo_app, headers={"X-Requested-With": "test"}) as c:
        yield c


@pytest.fixture
def visitor(anon):
    login(anon, "demo", DEMO_PW)
    return anon


@pytest.fixture
def song(library):
    library.add("a/01.mp3", tags("Song One", album="First"))
    library.add("a/02.mp3", tags("Song Two", album="First", track=2))
    library.scan()


def count(db, table) -> int:
    with db.read() as conn:
        return conn.execute(select(func.count()).select_from(table)).scalar_one()


def first_id(db, table) -> int:
    with db.read() as conn:
        return conn.execute(select(table.c.id).limit(1)).scalar_one()


def assert_refused(r):
    assert r.status_code == 403, (r.request.method, r.request.url, r.status_code, r.text)
    assert r.json()["error"] == {"code": "demo", "message": demo.MESSAGE}


# --- the account and the login page -------------------------------------------------------------


def test_start_creates_the_demo_account(anon, db):
    with db.read() as conn:
        row = conn.execute(select(users).where(users.c.username == "demo")).one()
        assert row.role == "user" and row.status == "active"
        assert auth_service.setup_pending(conn) is False
    status = anon.get("/api/v1/setup").json()
    assert status["needs_setup"] is False
    assert status["demo"] == {"username": "demo", "password": DEMO_PW}


def test_the_login_page_shows_no_demo_outside_demo_mode(client):
    assert client.get("/api/v1/setup").json()["demo"] is None


def test_visitor_sees_demo_flag(visitor, client):
    assert visitor.get("/api/v1/auth/me/settings").json()["demo"] is True


def test_account_is_repaired_at_start(demo_settings, db):
    """A changed password or role (e.g. in a restored snapshot) is set back at the next start."""
    create_user(db, "demo", "something-else", role="admin")
    api = create_app(demo_settings, db)
    with TestClient(api, headers={"X-Requested-With": "test"}) as c:
        login(c, "demo", DEMO_PW)
        assert c.get("/api/v1/auth/me").json()["role"] == "user"


def test_scans_do_not_wait_for_a_setup_dialog(demo_settings, db):
    with db.read() as conn:
        assert auth_service.setup_holds_scan(conn, demo_settings) is False


# --- no admin at all ----------------------------------------------------------------------------


def test_admin_cannot_log_in(anon, db):
    create_user(db, "admin", ADMIN_PW, "admin")
    assert_refused(anon.post("/api/v1/auth/login", json={"username": "admin", "password": ADMIN_PW}))
    assert_refused(anon.post("/api/v1/auth/app-login", json={"username": "admin", "password": ADMIN_PW}))


def test_admin_sessions_from_before_are_dropped_and_refused(settings, demo_settings, db, admin):
    normal = create_app(settings, db)
    with TestClient(normal, headers={"X-Requested-With": "test"}) as c:
        login(c, "admin", ADMIN_PW)
        cookie = c.cookies.get("audium_session")
        token = c.post("/api/v1/auth/tokens", json={"name": "script"}).json()["token"]
    with TestClient(create_app(demo_settings, db)) as c:
        # Dropped at the start ...
        assert c.get("/api/v1/auth/me", cookies={"audium_session": cookie}).status_code == 401
        assert c.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    with db.read() as conn:
        assert conn.execute(select(func.count()).select_from(sessions)).scalar_one() == 0
    # ... and refused if one appears anyway (made while the demo runs, e.g. by another process).
    with TestClient(create_app(demo_settings, db)) as c:
        with db.write() as conn:
            _user, session = auth_service.login(conn, settings, "admin", ADMIN_PW, "1.2.3.4", None)
        assert_refused(c.get("/api/v1/auth/me", cookies={"audium_session": session.token}))


def test_admin_endpoints_are_closed_to_the_visitor(visitor):
    assert visitor.get("/api/v1/admin/users").status_code == 403
    assert visitor.get("/api/v1/admin/roots").status_code == 403


def test_cli_admin_commands_refuse(monkeypatch, demo_settings, capsys):
    monkeypatch.setattr(cli, "_setup", lambda _proc: demo_settings)
    for argv in (["admin", "reset-password", "demo"], ["admin", "create-user", "eve", "--password", "x" * 10]):
        with pytest.raises(SystemExit) as exc:
            cli.main(argv)
        assert exc.value.code == 1
    assert "demo mode" in capsys.readouterr().err


# --- every write path of the web API is refused --------------------------------------------------

ALLOWED = {("POST", "/auth/login"), ("POST", "/auth/logout"), ("POST", "/rules/preview")}
NO_OPS = {
    ("POST", "/history"),
    ("POST", "/history/{play_id}/listened"),
    ("POST", "/radio/skips"),
    ("POST", "/radio/dislikes"),
    ("PUT", "/devices/{device_id}/state"),
}


def write_routes(app) -> list[tuple[str, str]]:
    """All methods that are not reads, from the OpenAPI schema (every web API route is in it)."""
    out = []
    for path, ops in app.openapi()["paths"].items():
        if path.startswith("/api/v1/"):
            out += [(m.upper(), path.removeprefix("/api/v1")) for m in ops if m not in ("get", "head", "options")]
    return sorted(out)


def test_the_policy_covers_the_routes(demo_app):
    """Every write route is either refused, or in one of the short, reviewed lists."""
    routes = set(write_routes(demo_app))
    assert routes >= ALLOWED | NO_OPS
    assert len(routes) > 60  # all routers are mounted


def test_every_write_endpoint_is_refused(visitor, demo_app, db, song):
    users_before = count(db, users)
    for method, path in write_routes(demo_app):
        if (method, path) in ALLOWED | NO_OPS:
            continue
        url = "/api/v1" + re.sub(r"\{[^}]+\}", "1", path)
        assert_refused(visitor.request(method, url, json={}))
        # Also without being logged in, and with a form body (no CSRF header).
        assert_refused(TestClient(demo_app).request(method, url, data={"x": "1"}))
    assert count(db, users) == users_before


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/setup", {"username": "eve", "password": "eve-password-1"}),
        ("POST", "/playlists", {"name": "Mine"}),
        ("PUT", "/favorites/track/1", None),
        ("PATCH", "/auth/me", {"display_name": "Eve"}),
        ("POST", "/auth/me/password", {"current_password": DEMO_PW, "new_password": "new-password-1"}),
        ("PATCH", "/auth/me/settings", {"theme": "light"}),
        ("POST", "/auth/app-passwords", {"name": "phone"}),
        ("POST", "/auth/tokens", {"name": "script"}),
        ("DELETE", "/auth/sessions/1", None),
        ("POST", "/auth/register", {"invite_token": "x", "username": "eve", "password": "eve-password-1"}),
        ("POST", "/admin/users", {"username": "eve", "password": "eve-password-1"}),
        ("POST", "/admin/invites", {"role": "admin"}),
        ("POST", "/admin/scan", {}),
        ("POST", "/admin/roots", {"path": "/music"}),
        ("PATCH", "/admin/settings", {"language": "en"}),
        ("POST", "/admin/setup/reset", {"password": DEMO_PW}),
        ("POST", "/admin/setup/complete", {"roots": None}),
        ("PUT", "/playlists/1/cover", {"preset": 1}),
        ("POST", "/playlists/1/cover", None),
        ("POST", "/autoplaylists/1/freeze", {"name": "Mine"}),
        ("POST", "/devices/x/commands", {"action": "pause"}),
    ],
)
def test_named_write_paths_are_refused(visitor, method, path, body):
    assert_refused(visitor.request(method, "/api/v1" + path, json=body))


def test_upload_is_refused(visitor):
    r = visitor.post(
        "/api/v1/playlists/1/cover", content=b"\xff\xd8\xff" + b"0" * 1000, headers={"Content-Type": "image/jpeg"}
    )
    assert_refused(r)


def test_nothing_was_stored(visitor, db, song):
    track_id = first_id(db, tracks)
    visitor.put(f"/api/v1/favorites/track/{track_id}")
    visitor.post("/api/v1/playlists", json={"name": "Mine", "track_ids": [track_id]})
    visitor.post("/api/v1/auth/app-passwords", json={"name": "phone"})
    assert count(db, favorites) == 0
    assert count(db, playlists) == 0
    assert count(db, app_passwords) == 1  # the demo's own


# --- playback, browsing, search, radio keep working ----------------------------------------------


def test_browsing_and_playing_work(visitor, db, song):
    track_id = first_id(db, tracks)
    assert visitor.get("/api/v1/albums").json()["items"]
    assert visitor.get("/api/v1/search", params={"q": "song"}).status_code == 200
    assert visitor.get(f"/api/v1/tracks/{track_id}/radio").status_code == 200
    assert visitor.get("/api/v1/autoplaylists").status_code == 200
    stream = visitor.get(f"/api/v1/tracks/{track_id}/stream")
    assert stream.status_code == 200 and stream.content
    preview = visitor.post(
        "/api/v1/rules/preview",
        json={"rule": {"match": "all", "conditions": [{"field": "year", "op": "between", "value": [1900, 2100]}]}},
    )
    assert preview.status_code == 200, preview.text


def test_player_reports_are_accepted_and_dropped(visitor, db, song):
    track_id = first_id(db, tracks)
    r = visitor.post("/api/v1/history", json={"track_id": track_id, "played_ms": 1000})
    assert r.status_code == 200 and r.json() == {"ok": True, "id": 0}
    assert visitor.post("/api/v1/history/0/listened", json={"listened_ms": 5000}).json() == {"ok": True}
    station = {"track_id": track_id, "station": f"track:{track_id}"}
    assert visitor.post("/api/v1/radio/skips", json=station).json() == {"ok": True}
    assert visitor.post("/api/v1/radio/dislikes", json=station).json() == {"ok": True}
    assert visitor.put("/api/v1/devices/abc/state", json={}).status_code == 204
    assert count(db, play_history) == 0


def test_no_remote_control_between_visitors(visitor):
    assert visitor.get("/api/v1/devices").json() == []
    assert visitor.get("/api/v1/devices/known").json() == []


def test_visitors_do_not_see_each_others_sessions(demo_app, visitor):
    # All visitors share one account: the session list would show everyone's IP and browser.
    with TestClient(demo_app, headers={"X-Requested-With": "test", "User-Agent": "other-visitor"}) as other:
        login(other, "demo", DEMO_PW)
        mine = visitor.get("/api/v1/auth/sessions").json()
    assert len(mine) == 1 and mine[0]["current"] is True
    assert all(s["user_agent"] != "other-visitor" for s in mine)


# --- logins -------------------------------------------------------------------------------------


def test_wrong_passwords_cannot_lock_everyone_out(anon, demo_settings):
    # The password is public: a per-username lock would only let anyone shut the demo for all.
    for _ in range(demo_settings.login_max_attempts + 1):
        r = anon.post("/api/v1/auth/login", json={"username": "demo", "password": "wrong-pass"})
        assert r.status_code == 401
    login(anon, "demo", DEMO_PW)


def test_failed_logins_store_no_counter_for_the_username(anon, app_user, db):
    anon.post("/api/v1/auth/login", json={"username": "demo", "password": "wrong-pass"})
    Sub(app_user.client, "demo", "wrong-pass").code("ping")
    with db.read() as conn:
        keys = set(conn.execute(select(login_attempts.c.key)).scalars())
    assert keys and not any("user:" in k for k in keys)


def test_one_address_is_still_limited(anon, demo_settings):
    for _ in range(demo_settings.login_max_attempts * 3):
        anon.post("/api/v1/auth/login", json={"username": "demo", "password": "wrong-pass"})
    r = anon.post("/api/v1/auth/login", json={"username": "demo", "password": DEMO_PW})
    assert r.status_code == 429


def test_logout_works(visitor):
    assert visitor.post("/api/v1/auth/logout").status_code == 200
    assert visitor.get("/api/v1/auth/me").status_code == 401


def test_under_base_path(demo_settings, db):
    api = create_app(demo_settings.model_copy(update={"base_path": "/audium"}), db)
    with TestClient(api, headers={"X-Requested-With": "test"}) as c:
        r = c.post("/audium/api/v1/auth/login", json={"username": "demo", "password": DEMO_PW})
        assert r.status_code == 200
        assert_refused(c.post("/audium/api/v1/playlists", json={"name": "Mine"}))


# --- Subsonic -----------------------------------------------------------------------------------


@pytest.fixture
def app_user(demo_app, anon):
    return Sub(TestClient(demo_app), "demo", DEMO_PW)


SUBSONIC_WRITES = [
    ("star", [("id", "tr-1")]),
    ("unstar", [("id", "tr-1")]),
    ("setRating", [("id", "tr-1"), ("rating", "5")]),
    ("createPlaylist", [("name", "Mine")]),
    ("updatePlaylist", [("playlistId", "pl-1"), ("name", "x")]),
    ("deletePlaylist", [("id", "pl-1")]),
    ("createBookmark", [("id", "tr-1"), ("position", "5")]),
    ("deleteBookmark", [("id", "tr-1")]),
    ("startScan", []),
]


def test_subsonic_logs_in_with_the_demo_password(app_user):
    ok(app_user.raw("ping"))
    Sub(app_user.client, "demo", DEMO_PW, method="plain").get("ping")


def test_subsonic_wrong_passwords_cannot_lock_everyone_out(app_user, demo_settings):
    wrong = Sub(app_user.client, "demo", "wrong-pass")
    for _ in range(demo_settings.login_max_attempts + 1):
        assert wrong.code("ping") == 40
    ok(app_user.raw("ping"))


def test_app_use_is_not_shown_to_other_visitors(app_user, visitor):
    # The app name (Subsonic "c") is chosen freely: stored on the shared app password, it would
    # be a message board that every visitor sees under "Connect apps".
    ok(app_user.raw("ping"))
    [entry] = visitor.get("/api/v1/auth/app-passwords").json()
    assert entry["last_client"] is None and entry["last_used_at"] is None


def test_subsonic_one_address_is_still_limited(app_user, demo_settings):
    wrong = Sub(app_user.client, "demo", "wrong-pass")
    for _ in range(demo_settings.login_max_attempts * 3):
        wrong.code("ping")
    assert app_user.code("ping") == 40


@pytest.mark.parametrize(("name", "params"), SUBSONIC_WRITES)
def test_subsonic_writes_are_refused(app_user, name, params, song):
    r = app_user.raw(name, params)
    assert error_code(r) == 50
    assert r.json()["subsonic-response"]["error"]["message"] == "In der Demo ist das nicht möglich."


def test_every_registered_subsonic_method_is_classified():
    from audium.api.subsonic.routing import _HANDLERS

    refused = {n for n in _HANDLERS if demo.subsonic_decision(n) is None}
    assert refused == {name for name, _ in SUBSONIC_WRITES}


def test_subsonic_reads_work_and_reports_are_dropped(app_user, db, song):
    assert app_user.get("getAlbumList2", [("type", "newest")])["albumList2"]["album"]
    assert app_user.get("search3", [("query", "song")])["searchResult3"]
    songs = app_user.get("getRandomSongs")["randomSongs"]["song"]
    ok(app_user.raw("scrobble", [("id", songs[0]["id"])]))
    ok(app_user.raw("savePlayQueue", [("id", songs[0]["id"])]))
    assert count(db, play_history) == 0
    assert "playQueue" not in app_user.get("getPlayQueue")


def test_subsonic_refuses_admins(demo_app, db, anon):
    """An app password of an admin, from before the demo: refused like everything else."""
    from audium.services import app_passwords as app_pw

    admin = create_user(db, "admin", ADMIN_PW, "admin")
    with db.write() as conn:
        _out, pw = app_pw.create(conn, demo_app.state.secrets, admin.id, "phone")
    assert error_code(Sub(TestClient(demo_app), "admin", pw).raw("getAlbumList2", [("type", "newest")])) == 50
