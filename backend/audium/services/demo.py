"""Demo mode (AUDIUM_DEMO=true, docs/demo.md): a public instance that visitors can try.

Everyone shares one plain user account, whose name and password the login page shows. Nothing a
visitor does is stored: the API refuses every change (api/demo.py), plays and skips are accepted
and dropped, and no admin can log in or act. The server itself still scans and analyses the music.

The policy lives here, in one place: which requests of the web API and which Subsonic methods may
pass. Everything not listed is refused, so a new endpoint that writes is blocked until someone
decides otherwise.
"""

import re

from sqlalchemy import Connection, delete, select, update

from audium.auth import passwords
from audium.auth.secretbox import SecretBox
from audium.config import Settings
from audium.db.schema import api_tokens, sessions, users
from audium.errors import Forbidden
from audium.logging import get_logger
from audium.services import app_passwords
from audium.services.users import create_user, normalize_username
from audium.util import now_ms

log = get_logger(__name__)

# The API speaks English (the web UI translates it, frontend/src/lib/errors.ts).
MESSAGE = "not possible in the demo"
# For the Subsonic apps, which show the server's text as it is (audium/i18n.py).
MESSAGE_DE = "In der Demo ist das nicht möglich."
CODE = "demo"
APP_PASSWORD_NAME = "Demo"


class DemoRefused(Forbidden):
    code = CODE

    def __init__(self) -> None:
        super().__init__(MESSAGE)


# --- web API -----------------------------------------------------------------------------------
# Paths are relative to /api/v1. Read-only methods (GET, HEAD, OPTIONS) always pass; admin-only
# reads are closed by the role check, and no admin can be logged in.

# Requests that change something, but may pass: they only read, or touch the visitor's own login.
ALLOWED: tuple[tuple[str, re.Pattern], ...] = (
    ("POST", re.compile(r"/auth/login")),
    ("POST", re.compile(r"/auth/logout")),
    ("POST", re.compile(r"/rules/preview")),  # tries a rule, saves nothing
)

# Reports of the player: answered as if they were stored, so playback runs as usual.
_OK = b'{"ok":true}'
NO_OPS: tuple[tuple[str, re.Pattern, int, bytes], ...] = (
    ("POST", re.compile(r"/history"), 200, b'{"ok":true,"id":0}'),
    ("POST", re.compile(r"/history/\d+/listened"), 200, _OK),
    ("POST", re.compile(r"/radio/skips"), 200, _OK),
    ("POST", re.compile(r"/radio/dislikes"), 200, _OK),
    ("PUT", re.compile(r"/devices/[^/]+/state"), 204, b""),
)

READ_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def web_decision(method: str, path: str) -> tuple[int, bytes] | None | bool:
    """For a request to /api/v1<path>: True = pass, (status, body) = answer this instead and
    store nothing, None = refuse."""
    if method in READ_METHODS:
        return True
    for m, pattern in ALLOWED:
        if m == method and pattern.fullmatch(path):
            return True
    for m, pattern, status, body in NO_OPS:
        if m == method and pattern.fullmatch(path):
            return status, body
    return None


# --- Subsonic API ------------------------------------------------------------------------------

SUBSONIC_READ_EXTRA = frozenset({"stream", "download", "ping", "tokenInfo"})
# Reported by the apps while they play; answered with "ok" and dropped.
SUBSONIC_NO_OPS = frozenset({"scrobble", "savePlayQueue"})


def subsonic_decision(name: str) -> bool | None:
    """True = run it, False = answer "ok" without running it, None = refuse."""
    if name.startswith(("get", "search")) or name in SUBSONIC_READ_EXTRA:
        return True
    if name in SUBSONIC_NO_OPS:
        return False
    return None


# --- the account -------------------------------------------------------------------------------


def ensure_account(conn: Connection, settings: Settings, box: SecretBox) -> None:
    """At every start: the demo account exists, is an active plain user with the configured
    password, and has one app password with the same value (for Subsonic apps). Admin sessions
    and tokens are dropped: no admin acts on a demo instance."""
    username = normalize_username(settings.demo_user)
    row = conn.execute(select(users).where(users.c.username == username)).first()
    if row is None:
        user_id = create_user(conn, username, settings.demo_password, role="user", display_name="Demo").id
        log.info("demo.account_created", username=username)
    else:
        user_id = row.id
        conn.execute(
            update(users)
            .where(users.c.id == user_id)
            .values(
                role="user",
                status="active",
                password_hash=passwords.hash_password(settings.demo_password),
                updated_at=now_ms(),
            )
        )
    app_passwords.replace_all(conn, box, user_id, APP_PASSWORD_NAME, settings.demo_password)
    admins = select(users.c.id).where(users.c.role == "admin")
    conn.execute(delete(sessions).where(sessions.c.user_id.in_(admins)))
    conn.execute(delete(api_tokens).where(api_tokens.c.user_id.in_(admins)))
    if settings.admin_user or settings.admin_password:
        log.warning("demo.admin_env_ignored", hint="AUDIUM_ADMIN_* has no effect in demo mode.")


def locks_usernames(settings: Settings) -> bool:
    """Whether failed logins lock a username. Not in demo mode: the password is public, so a lock
    on the shared name would only let anyone shut every visitor out. The per-address limit stays."""
    return not settings.demo


def refuse_admin(settings: Settings, is_admin: bool) -> None:
    """In demo mode no admin may log in or act, whatever is in the database."""
    if settings.demo and is_admin:
        raise DemoRefused()
