"""Playlists: CRUD, items, sharing.

Ordering: items carry a server-assigned integer `position` with gaps (GAP apart). Inserting
between two items picks a free integer between their positions; when there is none left the
playlist is renumbered inside the same transaction. Clients never compute positions, they say
"after item X". Because every write runs in one serialized SQLite transaction, two editors
inserting at the same spot both succeed, one after the other, and no edit is lost.

Every change bumps `version` and writes a row to playlist_events. The API layer pushes those
rows to connected clients (SSE) after the commit; clients that missed some catch up from the
table with Last-Event-ID.
"""

import json
import re
from dataclasses import dataclass

from sqlalchemy import Connection, and_, case, delete, func, insert, or_, select, update

from audium.analysis import autoplaylists as smart
from audium.analysis import rules
from audium.db.schema import covers, playlist_events, playlist_items, playlist_shares, playlists, tracks, users
from audium.errors import BadRequest, Conflict, NotFound
from audium.services.library import track_item, track_select
from audium.services.permissions import playlist_role, require_playlist
from audium.services.users import User
from audium.util import now_ms

GAP = 1024
MAX_ITEMS = 20_000
MAX_ADD = 5_000
VISIBILITIES = ("private", "users")
SHARE_ROLES = ("viewer", "editor")
COVER_PRESETS = 25  # built-in cover designs, drawn by the web UI
# A placeholder's reference: made by an app for a track that lies on its device only. The server
# never looks inside; it only keeps it and gives it back to the user who added it.
LOCAL_REF = re.compile(r"[A-Za-z0-9_.-]{1,64}")
_EVENT_RETENTION_MS = 7 * 86_400_000


@dataclass(frozen=True)
class Event:
    seq: int
    playlist_id: int
    type: str  # created | updated | items | shares | deleted
    version: int
    actor_id: int | None
    recipients: list[int] | str  # user ids, or "*"

    def visible_to(self, user_id: int) -> bool:
        return self.recipients == "*" or user_id in self.recipients


# --- helpers -------------------------------------------------------------------------------


def _clean_name(name: str) -> str:
    n = " ".join(name.split())[:200]
    if not n:
        raise BadRequest("name must not be empty")
    return n


# Their tracks cannot be added, removed or moved by hand.
FIXED_KINDS = ("smart", "rewind", "weekly_mix")


def _not_fixed(row) -> None:
    if row.kind == "smart":
        raise BadRequest("smart playlists fill themselves from their rule; edit the rule instead")
    if row.kind == "rewind":
        raise BadRequest("the tracks of a Rewind come from your listening history")
    if row.kind == "weekly_mix":
        raise BadRequest("the tracks of the Mix der Woche are chosen by audium and replaced every week")


def _check_version(row, if_version: int | None) -> None:
    if if_version is not None and if_version != row.version:
        raise Conflict("the playlist was changed meanwhile", version=row.version)


def _recipients(conn: Connection, playlist_id: int, owner_id: int, visibility: str, extra=()) -> list[int] | str:
    if visibility == "users":
        return "*"
    ids = {owner_id, *extra}
    ids.update(
        r[0]
        for r in conn.execute(select(playlist_shares.c.user_id).where(playlist_shares.c.playlist_id == playlist_id))
    )
    return sorted(ids)


def _event(conn: Connection, row, type_: str, actor: User, recipients=None) -> Event:
    version = row.version
    rec = recipients if recipients is not None else _recipients(conn, row.id, row.owner_id, row.visibility)
    seq = conn.execute(
        insert(playlist_events).values(
            playlist_id=row.id,
            type=type_,
            actor_id=actor.id,
            version=version,
            recipients_json=json.dumps(rec),
            at=now_ms(),
        )
    ).inserted_primary_key[0]
    return Event(seq, row.id, type_, version, actor.id, rec)


def _touch(conn: Connection, playlist_id: int, *, items_changed: bool):
    """Bump the version (and recompute the cached item stats); returns the fresh row."""
    values: dict = {"version": playlists.c.version + 1, "updated_at": now_ms()}
    if items_changed:
        stats = conn.execute(
            select(func.count(), func.coalesce(func.sum(tracks.c.duration_ms), 0))
            .select_from(playlist_items.join(tracks, tracks.c.id == playlist_items.c.track_id))
            .where(playlist_items.c.playlist_id == playlist_id)
        ).one()
        first_cover = conn.execute(
            select(covers.c.hash)
            .select_from(
                playlist_items.join(tracks, tracks.c.id == playlist_items.c.track_id).join(
                    covers, covers.c.id == tracks.c.cover_id
                )
            )
            .where(playlist_items.c.playlist_id == playlist_id)
            .order_by(playlist_items.c.position, playlist_items.c.id)
            .limit(1)
        ).scalar()
        values.update(item_count=stats[0], duration_ms=stats[1], cover_hash=first_cover)
    conn.execute(update(playlists).where(playlists.c.id == playlist_id).values(**values))
    return conn.execute(select(playlists).where(playlists.c.id == playlist_id)).one()


def _clean_refs(local_refs: list[str]) -> list[str]:
    for ref in local_refs:
        if not LOCAL_REF.fullmatch(ref):
            raise BadRequest("local_refs may only hold letters, digits, dot, dash and underscore (1 to 64 characters)")
    return list(local_refs)


def _existing_track_ids(conn: Connection, track_ids: list[int]) -> list[int]:
    found: set[int] = set()
    for i in range(0, len(track_ids), 500):
        chunk = track_ids[i : i + 500]
        found.update(r[0] for r in conn.execute(select(tracks.c.id).where(tracks.c.id.in_(chunk))))
    return [t for t in track_ids if t in found]


# --- reading -------------------------------------------------------------------------------


def own_placeholders(conn: Connection, user_id: int, playlist_ids: list[int] | None = None) -> dict[int, int]:
    """How many placeholders the user put into each playlist: the app resolves them on its device,
    so it knows where its counts and times need them (the cached ones leave them out)."""
    stmt = (
        select(playlist_items.c.playlist_id, func.count())
        .where(playlist_items.c.local_ref.is_not(None), playlist_items.c.added_by == user_id)
        .group_by(playlist_items.c.playlist_id)
    )
    if playlist_ids is not None:
        stmt = stmt.where(playlist_items.c.playlist_id.in_(playlist_ids))
    return {r[0]: r[1] for r in conn.execute(stmt)}


def playlist_out(conn: Connection, row, role: str, placeholders: int = 0) -> dict:
    owner = conn.execute(select(users.c.username, users.c.display_name).where(users.c.id == row.owner_id)).first()
    if row.cover_id is not None:
        cover = conn.execute(select(covers.c.hash).where(covers.c.id == row.cover_id)).scalar()
        # A design carries its drawn image too (the web UI uploads it with the number), so that
        # Subsonic apps, which cannot draw the designs, show it; without it: None until the owner opens it.
        source = "preset" if row.cover_preset else "upload"
    elif row.cover_preset:
        cover, source = None, "preset"
    else:
        cover, source = row.cover_hash, "auto"
    return {
        "id": row.id,
        "name": row.name,
        "description": row.description,
        "visibility": row.visibility,
        "kind": row.kind,
        # Manual playlists keep the filters of "fill automatically" in the same column; they never
        # refresh themselves (only smart ones do, see analysis/autoplaylists.py).
        "rule": json.loads(row.rule_json) if row.rule_json and row.kind == "smart" else None,
        "fill_rule": json.loads(row.rule_json) if row.rule_json and row.kind == "manual" else None,
        "owner": {"id": row.owner_id, "username": owner.username, "display_name": owner.display_name},
        "role": role,
        "version": row.version,
        # Only what the server knows: placeholders are not in them (own_placeholders says how many
        # of the user's there are).
        "item_count": row.item_count,
        "duration_ms": row.duration_ms,
        "own_placeholders": placeholders,
        "cover": cover,
        "cover_preset": row.cover_preset,
        "cover_source": source,
        "saved": bool(row.saved),
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def list_playlists(
    conn: Connection, user: User, scope: str, limit: int, offset: int, placeholders: bool = False
) -> list[dict]:
    """scope: mine (owned), shared (shared with me), public (visible to all, not mine), all."""
    share = playlist_shares.alias("s")
    role = case(
        (playlists.c.owner_id == user.id, "owner"),
        (share.c.role.is_not(None), share.c.role),
        else_="viewer",
    ).label("role")
    stmt = select(playlists, role).outerjoin(
        share, and_(share.c.playlist_id == playlists.c.id, share.c.user_id == user.id)
    )
    if scope == "mine":
        stmt = stmt.where(playlists.c.owner_id == user.id)
    elif scope == "shared":
        stmt = stmt.where(share.c.user_id.is_not(None), playlists.c.owner_id != user.id)
    elif scope == "public":
        stmt = stmt.where(playlists.c.visibility == "users", playlists.c.owner_id != user.id, share.c.user_id.is_(None))
    elif scope == "all":
        stmt = stmt.where(
            or_(playlists.c.owner_id == user.id, share.c.user_id.is_not(None), playlists.c.visibility == "users")
        )
    else:
        raise BadRequest("scope must be mine, shared, public or all")
    rows = conn.execute(stmt.order_by(func.lower(playlists.c.name), playlists.c.id).limit(limit).offset(offset)).all()
    held = own_placeholders(conn, user.id, [r.id for r in rows]) if rows and placeholders else {}
    return [playlist_out(conn, r, r.role, held.get(r.id, 0)) for r in rows]


def get_playlist(conn: Connection, user: User, playlist_id: int, placeholders: bool = False) -> dict:
    """`placeholders`: also count the user's own placeholders (one more statement, so only on request)."""
    row, role = require_playlist(conn, user, playlist_id, "view")
    held = own_placeholders(conn, user.id, [playlist_id]).get(playlist_id, 0) if placeholders else 0
    return playlist_out(conn, row, role, held)


def _track_items(conn: Connection, playlist_id: int, limit: int, offset: int):
    """The items that hold tracks, in one query (the web UI's and Subsonic's way: nothing else)."""
    rows = conn.execute(
        track_select()
        .add_columns(
            playlist_items.c.id.label("item_id"),
            playlist_items.c.added_by,
            playlist_items.c.added_at,
            playlist_items.c.auto,
            tracks.c.missing_since,
        )
        .join(playlist_items, playlist_items.c.track_id == tracks.c.id)
        .where(playlist_items.c.playlist_id == playlist_id)
        .order_by(playlist_items.c.position, playlist_items.c.id)
        .limit(limit)
        .offset(offset)
    ).all()
    total = conn.execute(
        select(func.count())
        .select_from(playlist_items)
        .where(playlist_items.c.playlist_id == playlist_id, playlist_items.c.track_id.is_not(None))
    ).scalar_one()
    items = [
        {
            "item_id": r.item_id,
            "added_by": r.added_by,
            "added_at": r.added_at,
            "auto": r.auto,
            "available": r.missing_since is None,
            "track": track_item(r),
            "local_ref": None,
        }
        for r in rows
    ]
    return items, total


def list_items(conn: Connection, user: User, playlist_id: int, limit: int, offset: int, placeholders: bool = False):
    """The playlist's tracks. `placeholders`: the user's own placeholders too (item with `track`
    None and its `local_ref`), for the app that can resolve them. Nobody else's are ever given
    out, and without the flag (web UI, other clients) none: they cannot play them."""
    require_playlist(conn, user, playlist_id, "view")
    if not placeholders:
        return _track_items(conn, playlist_id, limit, offset)
    shown = or_(
        playlist_items.c.track_id.is_not(None),
        and_(playlist_items.c.local_ref.is_not(None), playlist_items.c.added_by == user.id),
    )
    entries = conn.execute(
        select(
            playlist_items.c.id,
            playlist_items.c.track_id,
            playlist_items.c.local_ref,
            playlist_items.c.added_by,
            playlist_items.c.added_at,
            playlist_items.c.auto,
        )
        .where(playlist_items.c.playlist_id == playlist_id, shown)
        .order_by(playlist_items.c.position, playlist_items.c.id)
        .limit(limit)
        .offset(offset)
    ).all()
    wanted = {e.track_id for e in entries if e.track_id is not None}
    found = {
        r.id: r for r in conn.execute(track_select().add_columns(tracks.c.missing_since).where(tracks.c.id.in_(wanted)))
    }
    total = conn.execute(
        select(func.count()).select_from(playlist_items).where(playlist_items.c.playlist_id == playlist_id, shown)
    ).scalar_one()
    items = [
        {
            "item_id": e.id,
            "added_by": e.added_by,
            "added_at": e.added_at,
            "auto": e.auto,
            "available": e.local_ref is None and found[e.track_id].missing_since is None,
            "track": None if e.local_ref is not None else track_item(found[e.track_id]),
            "local_ref": e.local_ref,
        }
        for e in entries
    ]
    return items, total


def available_items(conn: Connection, user: User, playlist_id: int) -> list[tuple[int, int]]:
    """(item id, track id) of the playable items in order (missing files left out), for
    clients that address items by their position in this list (Subsonic)."""
    require_playlist(conn, user, playlist_id, "view")
    return [
        (r.id, r.track_id)
        for r in conn.execute(
            select(playlist_items.c.id, playlist_items.c.track_id)
            .join(tracks, tracks.c.id == playlist_items.c.track_id)
            .where(playlist_items.c.playlist_id == playlist_id, tracks.c.missing_since.is_(None))
            .order_by(playlist_items.c.position, playlist_items.c.id)
        )
    ]


def all_item_ids(conn: Connection, playlist_id: int) -> list[int]:
    """The items of tracks (placeholders are not given: a client that replaces the tracks, like
    Subsonic's createPlaylist, never saw them and must not destroy them)."""
    return [
        r[0]
        for r in conn.execute(
            select(playlist_items.c.id).where(
                playlist_items.c.playlist_id == playlist_id, playlist_items.c.track_id.is_not(None)
            )
        )
    ]


# --- writing -------------------------------------------------------------------------------


def create_playlist(
    conn: Connection,
    user: User,
    name: str,
    description: str | None,
    visibility: str,
    track_ids: list[int],
    rule: dict | None = None,
    fill_rule: dict | None = None,
    auto_items: bool = False,
    local_refs: list[str] | None = None,
):
    """A manual playlist, or with `rule` a smart playlist that fills (and refreshes) itself.
    `fill_rule`: the filters that picked `track_ids` ("fill automatically"), kept to fill it anew.
    `auto_items`: the tracks were picked automatically all the same (a saved auto-playlist).
    `local_refs`: placeholders for tracks of the user's device, after the tracks (manual only)."""
    if visibility not in VISIBILITIES:
        raise BadRequest("visibility must be private or users")
    if local_refs and rule is not None:
        raise BadRequest("a smart playlist fills itself and cannot hold placeholders")
    clean_rule = rules.validate(rule) if rule is not None else None
    clean_fill = rules.validate(fill_rule) if fill_rule is not None and clean_rule is None else None
    stored_rule = clean_rule or clean_fill
    ts = now_ms()
    playlist_id = conn.execute(
        insert(playlists).values(
            owner_id=user.id,
            name=_clean_name(name),
            description=(description or "").strip()[:2000] or None,
            visibility=visibility,
            kind="smart" if clean_rule else "manual",
            rule_json=json.dumps(stored_rule) if stored_rule else None,
            version=1,
            created_at=ts,
            updated_at=ts,
        )
    ).inserted_primary_key[0]
    if clean_rule:
        smart.store_smart_items(conn, playlist_id, smart.evaluate_smart(conn, playlist_id, json.dumps(clean_rule)))
        row = conn.execute(select(playlists).where(playlists.c.id == playlist_id)).one()
    elif track_ids or local_refs:
        auto = auto_items or clean_fill is not None
        _insert_items(
            conn, playlist_id, user, track_ids, after_item_id=None, at_end=True, auto=auto, local_refs=local_refs or []
        )
        row = _touch(conn, playlist_id, items_changed=True)
    else:
        row = conn.execute(select(playlists).where(playlists.c.id == playlist_id)).one()
    return playlist_out(conn, row, "owner", len(local_refs or [])), _event(conn, row, "created", user)


def update_playlist(
    conn: Connection,
    user: User,
    playlist_id: int,
    *,
    name: str | None,
    description: str | None,
    visibility: str | None,
    rule: dict | None = None,
    fill_rule: dict | None = None,
    track_ids: list[int] | None = None,
    if_version: int | None = None,
):
    row, _ = require_playlist(conn, user, playlist_id, "manage")
    _check_version(row, if_version)
    values: dict = {}
    if rule is not None:
        if row.kind != "smart":
            raise BadRequest("only smart playlists have a rule")
        values["rule_json"] = json.dumps(rules.validate(rule))
    if fill_rule is not None or track_ids is not None:
        if row.kind != "manual":
            raise BadRequest("only manual playlists can be filled anew")
        if fill_rule is not None:
            values["rule_json"] = json.dumps(rules.validate(fill_rule))
    if name is not None:
        values["name"] = _clean_name(name)
    if description is not None:
        values["description"] = description.strip()[:2000] or None
    if visibility is not None:
        if visibility not in VISIBILITIES:
            raise BadRequest("visibility must be private or users")
        values["visibility"] = visibility
    if not values and track_ids is None:
        return playlist_out(conn, row, "owner", own_placeholders(conn, user.id, [row.id]).get(row.id, 0)), None
    # Recipients before the change too: someone losing access must hear about it.
    before = _recipients(conn, row.id, row.owner_id, row.visibility)
    if values:
        conn.execute(update(playlists).where(playlists.c.id == playlist_id).values(**values))
    if "rule_json" in values and row.kind == "smart":
        smart.store_smart_items(conn, playlist_id, smart.evaluate_smart(conn, playlist_id, values["rule_json"]))
    if track_ids is not None:
        # Filled anew: the new selection replaces every track (placeholders stay: they are not
        # in the selection, the filters cannot pick them).
        conn.execute(
            delete(playlist_items).where(
                playlist_items.c.playlist_id == playlist_id, playlist_items.c.track_id.is_not(None)
            )
        )
        _insert_items(conn, playlist_id, user, track_ids, after_item_id=None, at_end=True, auto=True)
    new = _touch(conn, playlist_id, items_changed=track_ids is not None)
    after = _recipients(conn, new.id, new.owner_id, new.visibility)
    rec = "*" if "*" in (before, after) else sorted({*before, *after})
    return (
        playlist_out(conn, new, "owner", own_placeholders(conn, user.id, [new.id]).get(new.id, 0)),
        _event(conn, new, "updated", user, rec),
    )


# --- Rewind (services/rewind.py): made and filled by audium, owned by the user ---------------


def _rewind_rule(year: int) -> str:
    return json.dumps({"year": year})


def find_rewind(conn: Connection, user_id: int, year: int):
    return conn.execute(
        select(playlists).where(
            playlists.c.owner_id == user_id, playlists.c.kind == "rewind", playlists.c.rule_json == _rewind_rule(year)
        )
    ).first()


def create_rewind(
    conn: Connection, user: User, year: int, track_ids: list[int], cover: tuple[str, int, int] | None
) -> None:
    """The playlist "Rewind <year>"; `cover`: the rendered image (see set_cover)."""
    ts = now_ms()
    playlist_id = conn.execute(
        insert(playlists).values(
            owner_id=user.id,
            name=f"Rewind {year}",
            visibility="private",
            kind="rewind",
            rule_json=_rewind_rule(year),
            cover_id=uploaded_cover_id(conn, cover) if cover else None,
            version=1,
            created_at=ts,
            updated_at=ts,
        )
    ).inserted_primary_key[0]
    _insert_items(conn, playlist_id, user, track_ids, after_item_id=None, at_end=True, auto=True)
    _event(conn, _touch(conn, playlist_id, items_changed=True), "created", user)


def refill_rewind(conn: Connection, user: User, row, track_ids: list[int]) -> bool:
    """Replace the tracks; False if they are these already."""
    current = conn.execute(
        select(playlist_items.c.track_id)
        .where(playlist_items.c.playlist_id == row.id)
        .order_by(playlist_items.c.position, playlist_items.c.id)
    )
    if [r[0] for r in current] == track_ids:
        return False
    conn.execute(delete(playlist_items).where(playlist_items.c.playlist_id == row.id))
    _insert_items(conn, row.id, user, track_ids, after_item_id=None, at_end=True, auto=True)
    _event(conn, _touch(conn, row.id, items_changed=True), "items", user)
    return True


# --- Mix der Woche (services/weekly_mix.py): made and replaced weekly by audium ---------------


def find_weekly_mix(conn: Connection, user_id: int):
    return conn.execute(
        select(playlists).where(playlists.c.owner_id == user_id, playlists.c.kind == "weekly_mix")
    ).first()


def save_weekly_mix(conn: Connection, user: User, name: str, description: str, track_ids: list[int]) -> None:
    """The user's Mix der Woche with these tracks: made, or the old one's tracks, name and description replaced."""
    row = find_weekly_mix(conn, user.id)
    if row is None:
        ts = now_ms()
        playlist_id = conn.execute(
            insert(playlists).values(
                owner_id=user.id,
                name=name,
                description=description,
                visibility="private",
                kind="weekly_mix",
                version=1,
                created_at=ts,
                updated_at=ts,
            )
        ).inserted_primary_key[0]
        _insert_items(conn, playlist_id, user, track_ids, after_item_id=None, at_end=True, auto=True)
        _event(conn, _touch(conn, playlist_id, items_changed=True), "created", user)
        return
    conn.execute(update(playlists).where(playlists.c.id == row.id).values(name=name, description=description))
    conn.execute(delete(playlist_items).where(playlist_items.c.playlist_id == row.id))
    _insert_items(conn, row.id, user, track_ids, after_item_id=None, at_end=True, auto=True)
    _event(conn, _touch(conn, row.id, items_changed=True), "items", user)


def set_saved(conn: Connection, user: User, playlist_id: int, saved: bool) -> None:
    """Hearts the Mix der Woche (or takes the heart back): only a saved one shows in the playlist list."""
    row = conn.execute(select(playlists).where(playlists.c.id == playlist_id, playlists.c.owner_id == user.id)).first()
    if row is None:
        raise NotFound("playlist not found")
    if row.kind != "weekly_mix":
        raise BadRequest("only the Mix der Woche can be saved this way")
    conn.execute(update(playlists).where(playlists.c.id == row.id).values(saved=saved))


def uploaded_cover_id(conn: Connection, rendered: tuple[str, int, int]) -> int:
    """The covers row of an uploaded image (already rendered by the cover store: hash, width,
    height), made if it is new. Also for the admin's covers of auto-playlists (services/auto.py)."""
    digest, width, height = rendered
    cover_id = conn.execute(select(covers.c.id).where(covers.c.hash == digest)).scalar()
    if cover_id is None:
        cover_id = conn.execute(
            insert(covers).values(hash=digest, source="upload", width=width, height=height, created_at=now_ms())
        ).inserted_primary_key[0]
    return cover_id


def set_cover(
    conn: Connection,
    user: User,
    playlist_id: int,
    *,
    preset: int | None = None,
    upload: tuple[str, int, int] | None = None,
):
    """The owner's choice of cover: a built-in design (1..COVER_PRESETS), an uploaded image
    (already rendered by the cover store: hash, width, height), or neither = the cover of the
    first track again. Both together: the design with its drawn image (for Subsonic apps)."""
    row, _ = require_playlist(conn, user, playlist_id, "manage")
    if preset is not None and not 1 <= preset <= COVER_PRESETS:
        raise BadRequest(f"preset must be between 1 and {COVER_PRESETS}")
    cover_id = uploaded_cover_id(conn, upload) if upload is not None else None
    # The previous upload is left to the scanner's orphan cleanup.
    conn.execute(update(playlists).where(playlists.c.id == row.id).values(cover_id=cover_id, cover_preset=preset))
    new = _touch(conn, playlist_id, items_changed=False)
    held = own_placeholders(conn, user.id, [playlist_id]).get(playlist_id, 0)
    return playlist_out(conn, new, "owner", held), _event(conn, new, "updated", user)


def delete_playlist(conn: Connection, user: User, playlist_id: int) -> Event:
    row, _ = require_playlist(conn, user, playlist_id, "manage")
    rec = _recipients(conn, row.id, row.owner_id, row.visibility)
    event = _event(conn, row, "deleted", user, rec)
    conn.execute(delete(playlists).where(playlists.c.id == playlist_id))
    return event


def _ordered_positions(conn: Connection, playlist_id: int, exclude: set[int] = frozenset()):
    rows = conn.execute(
        select(playlist_items.c.id, playlist_items.c.position)
        .where(playlist_items.c.playlist_id == playlist_id)
        .order_by(playlist_items.c.position, playlist_items.c.id)
    ).all()
    return [(r.id, r.position) for r in rows if r.id not in exclude]


def _renumber(conn: Connection, playlist_id: int) -> None:
    for i, (item_id, _pos) in enumerate(_ordered_positions(conn, playlist_id), start=1):
        conn.execute(update(playlist_items).where(playlist_items.c.id == item_id).values(position=i * GAP))


def _slot(
    conn: Connection, playlist_id: int, after_item_id: int | None, at_end: bool, n: int, exclude: set[int] = frozenset()
) -> list[int]:
    """n increasing free positions right after `after_item_id` (None = at the start, or at the
    end when `at_end`). Renumbers once if the gap is too small."""
    for attempt in range(2):
        order = _ordered_positions(conn, playlist_id, exclude)
        if at_end:
            lo = order[-1][1] if order else 0
            return [lo + GAP * (i + 1) for i in range(n)]
        if after_item_id is None:
            idx = -1
        else:
            idx = next((i for i, (item_id, _) in enumerate(order) if item_id == after_item_id), None)
            if idx is None:
                raise NotFound("after_item_id is not in this playlist")
        lo = order[idx][1] if idx >= 0 else None
        hi = order[idx + 1][1] if idx + 1 < len(order) else None
        if hi is None:
            base = lo if lo is not None else 0
            return [base + GAP * (i + 1) for i in range(n)]
        if lo is None:
            lo = hi - GAP * (n + 1)
        if hi - lo - 1 >= n:
            step = (hi - lo) / (n + 1)
            return [lo + int(step * (i + 1)) for i in range(n)]  # step >= 1: strictly increasing, < hi
        if attempt == 0:
            _renumber(conn, playlist_id)
    raise Conflict("could not find a position")  # pragma: no cover - renumbering always makes room


def _insert_items(
    conn, playlist_id, user, track_ids, after_item_id, at_end, auto=False, local_refs: list[str] | None = None
) -> list[int]:
    """The tracks, then the placeholders, in one go (the ids of the new items in this order)."""
    track_ids = _existing_track_ids(conn, track_ids)
    refs = _clean_refs(local_refs or [])
    if not track_ids and not refs:
        return []
    count = conn.execute(
        select(func.count()).select_from(playlist_items).where(playlist_items.c.playlist_id == playlist_id)
    ).scalar_one()
    if count + len(track_ids) + len(refs) > MAX_ITEMS:
        raise BadRequest(f"a playlist can hold at most {MAX_ITEMS} tracks")
    positions = _slot(conn, playlist_id, after_item_id, at_end, len(track_ids) + len(refs))
    ts = now_ms()
    entries = [{"track_id": t, "local_ref": None} for t in track_ids] + [
        {"track_id": None, "local_ref": r} for r in refs
    ]
    result = conn.execute(
        insert(playlist_items).returning(playlist_items.c.id, sort_by_parameter_order=True),
        [
            {
                "playlist_id": playlist_id,
                **entry,
                "position": p,
                "added_by": user.id,
                "added_at": ts,
                "auto": auto and entry["track_id"] is not None,
            }
            for entry, p in zip(entries, positions, strict=True)
        ],
    )
    return [r.id for r in result]


def existing_tracks(conn: Connection, user: User, playlist_id: int, track_ids: list[int]) -> list[int]:
    """Those of the tracks that are in the playlist already (each once, in the given order)."""
    require_playlist(conn, user, playlist_id, "edit")
    wanted = list(dict.fromkeys(track_ids))
    if not wanted:
        return []
    held = {
        r[0]
        for r in conn.execute(
            select(playlist_items.c.track_id).where(
                playlist_items.c.playlist_id == playlist_id, playlist_items.c.track_id.in_(wanted)
            )
        )
    }
    return [t for t in wanted if t in held]


def add_items(
    conn: Connection,
    user: User,
    playlist_id: int,
    track_ids: list[int],
    *,
    after_item_id: int | None = None,
    at_end: bool = True,
    if_version: int | None = None,
    local_refs: list[str] | None = None,
    skip_duplicates: bool = False,
):
    local_refs = local_refs or []
    if not track_ids and not local_refs:
        raise BadRequest("track_ids must not be empty")
    if len(track_ids) + len(local_refs) > MAX_ADD:
        raise BadRequest(f"at most {MAX_ADD} tracks per request")
    row, _ = require_playlist(conn, user, playlist_id, "edit")
    _not_fixed(row)
    _check_version(row, if_version)
    if skip_duplicates:
        # Also the same track twice in this request counts once.
        known = set(existing_tracks(conn, user, playlist_id, track_ids))
        track_ids = [t for t in dict.fromkeys(track_ids) if t not in known]
        if not track_ids and not local_refs:
            return [], row.version, None
    item_ids = _insert_items(conn, playlist_id, user, track_ids, after_item_id, at_end, local_refs=local_refs)
    if not item_ids:
        raise BadRequest("none of the tracks exist")
    new = _touch(conn, playlist_id, items_changed=True)
    return item_ids, new.version, _event(conn, new, "items", user)


def remove_items(conn: Connection, user: User, playlist_id: int, item_ids: list[int], if_version: int | None = None):
    row, _ = require_playlist(conn, user, playlist_id, "edit")
    _not_fixed(row)
    _check_version(row, if_version)
    # Removing an item someone else already removed is fine: the result is the same.
    conn.execute(
        delete(playlist_items).where(playlist_items.c.playlist_id == playlist_id, playlist_items.c.id.in_(item_ids))
    )
    new = _touch(conn, playlist_id, items_changed=True)
    return new.version, _event(conn, new, "items", user)


def move_item(
    conn: Connection,
    user: User,
    playlist_id: int,
    item_id: int,
    after_item_id: int | None,
    if_version: int | None = None,
):
    row, _ = require_playlist(conn, user, playlist_id, "edit")
    _not_fixed(row)
    _check_version(row, if_version)
    exists = conn.execute(
        select(playlist_items.c.id).where(playlist_items.c.id == item_id, playlist_items.c.playlist_id == playlist_id)
    ).scalar()
    if exists is None:
        raise NotFound("item not found")
    if after_item_id == item_id:
        raise BadRequest("an item cannot be moved after itself")
    (position,) = _slot(conn, playlist_id, after_item_id, False, 1, exclude={item_id})
    conn.execute(update(playlist_items).where(playlist_items.c.id == item_id).values(position=position))
    new = _touch(conn, playlist_id, items_changed=True)
    return new.version, _event(conn, new, "items", user)


# --- sharing -------------------------------------------------------------------------------


def list_shares(conn: Connection, user: User, playlist_id: int) -> list[dict]:
    require_playlist(conn, user, playlist_id, "view")
    rows = conn.execute(
        select(playlist_shares.c.user_id, playlist_shares.c.role, users.c.username, users.c.display_name)
        .join(users, users.c.id == playlist_shares.c.user_id)
        .where(playlist_shares.c.playlist_id == playlist_id)
        .order_by(users.c.username)
    ).all()
    return [
        {"user": {"id": r.user_id, "username": r.username, "display_name": r.display_name}, "role": r.role}
        for r in rows
    ]


def set_share(conn: Connection, user: User, playlist_id: int, target_user_id: int, role: str):
    row, _ = require_playlist(conn, user, playlist_id, "manage")
    if role not in SHARE_ROLES:
        raise BadRequest("role must be viewer or editor")
    if target_user_id == row.owner_id:
        raise BadRequest("the owner already has full access")
    target = conn.execute(select(users.c.status).where(users.c.id == target_user_id)).scalar()
    if target is None:
        raise NotFound("user not found")
    updated = conn.execute(
        update(playlist_shares)
        .where(playlist_shares.c.playlist_id == playlist_id, playlist_shares.c.user_id == target_user_id)
        .values(role=role)
    ).rowcount
    if not updated:
        conn.execute(
            insert(playlist_shares).values(
                playlist_id=playlist_id, user_id=target_user_id, role=role, created_at=now_ms()
            )
        )
    new = _touch(conn, playlist_id, items_changed=False)
    return list_shares(conn, user, playlist_id), _event(conn, new, "shares", user)


def remove_share(conn: Connection, user: User, playlist_id: int, target_user_id: int):
    row, _ = require_playlist(conn, user, playlist_id, "manage")
    before = _recipients(conn, row.id, row.owner_id, row.visibility)
    res = conn.execute(
        delete(playlist_shares).where(
            playlist_shares.c.playlist_id == playlist_id, playlist_shares.c.user_id == target_user_id
        )
    )
    if res.rowcount == 0:
        raise NotFound("share not found")
    new = _touch(conn, playlist_id, items_changed=False)
    # The removed user is told too, so their client can drop the playlist.
    return list_shares(conn, user, playlist_id), _event(conn, new, "shares", user, before)


def leave_share(conn: Connection, user: User, playlist_id: int) -> Event:
    """A user removes a playlist that was shared with them from their own list."""
    row = conn.execute(select(playlists).where(playlists.c.id == playlist_id)).first()
    if row is None or playlist_role(conn, user, row) not in ("editor", "viewer"):
        raise NotFound("playlist not found")
    before = _recipients(conn, row.id, row.owner_id, row.visibility)
    conn.execute(
        delete(playlist_shares).where(
            playlist_shares.c.playlist_id == playlist_id, playlist_shares.c.user_id == user.id
        )
    )
    new = _touch(conn, playlist_id, items_changed=False)
    return _event(conn, new, "shares", user, before)


# --- events --------------------------------------------------------------------------------


def events_since(conn: Connection, user_id: int, after_seq: int, limit: int = 500) -> list[Event]:
    rows = conn.execute(
        select(playlist_events).where(playlist_events.c.seq > after_seq).order_by(playlist_events.c.seq).limit(limit)
    ).all()
    out = []
    for r in rows:
        rec = json.loads(r.recipients_json)
        e = Event(r.seq, r.playlist_id, r.type, r.version, r.actor_id, rec)
        if e.visible_to(user_id):
            out.append(e)
    return out


def latest_event_seq(conn: Connection) -> int:
    return conn.execute(select(func.coalesce(func.max(playlist_events.c.seq), 0))).scalar_one()


def prune_events(conn: Connection) -> None:
    conn.execute(delete(playlist_events).where(playlist_events.c.at < now_ms() - _EVENT_RETENTION_MS))
