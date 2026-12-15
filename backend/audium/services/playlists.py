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
FIXED_KINDS = ("smart", "rewind")


def _not_fixed(row) -> None:
    if row.kind == "smart":
        raise BadRequest("smart playlists fill themselves from their rule; edit the rule instead")
    if row.kind == "rewind":
        raise BadRequest("the tracks of a Rewind come from your listening history")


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


def _existing_track_ids(conn: Connection, track_ids: list[int]) -> list[int]:
    found: set[int] = set()
    for i in range(0, len(track_ids), 500):
        chunk = track_ids[i : i + 500]
        found.update(r[0] for r in conn.execute(select(tracks.c.id).where(tracks.c.id.in_(chunk))))
    return [t for t in track_ids if t in found]


# --- reading -------------------------------------------------------------------------------


def playlist_out(conn: Connection, row, role: str) -> dict:
    owner = conn.execute(select(users.c.username, users.c.display_name).where(users.c.id == row.owner_id)).first()
    if row.cover_preset:
        cover, source = None, "preset"
    elif row.cover_id is not None:
        cover, source = conn.execute(select(covers.c.hash).where(covers.c.id == row.cover_id)).scalar(), "upload"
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
        "item_count": row.item_count,
        "duration_ms": row.duration_ms,
        "cover": cover,
        "cover_preset": row.cover_preset,
        "cover_source": source,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def list_playlists(conn: Connection, user: User, scope: str, limit: int, offset: int) -> list[dict]:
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
    rows = conn.execute(stmt.order_by(func.lower(playlists.c.name), playlists.c.id).limit(limit).offset(offset))
    return [playlist_out(conn, r, r.role) for r in rows]


def get_playlist(conn: Connection, user: User, playlist_id: int) -> dict:
    row, role = require_playlist(conn, user, playlist_id, "view")
    return playlist_out(conn, row, role)


def list_items(conn: Connection, user: User, playlist_id: int, limit: int, offset: int):
    require_playlist(conn, user, playlist_id, "view")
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
        select(func.count()).select_from(playlist_items).where(playlist_items.c.playlist_id == playlist_id)
    ).scalar_one()
    items = [
        {
            "item_id": r.item_id,
            "added_by": r.added_by,
            "added_at": r.added_at,
            "auto": r.auto,
            "available": r.missing_since is None,
            "track": track_item(r),
        }
        for r in rows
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
    return [r[0] for r in conn.execute(select(playlist_items.c.id).where(playlist_items.c.playlist_id == playlist_id))]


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
):
    """A manual playlist, or with `rule` a smart playlist that fills (and refreshes) itself.
    `fill_rule`: the filters that picked `track_ids` ("fill automatically"), kept to fill it anew.
    `auto_items`: the tracks were picked automatically all the same (a saved auto-playlist)."""
    if visibility not in VISIBILITIES:
        raise BadRequest("visibility must be private or users")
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
    elif track_ids:
        auto = auto_items or clean_fill is not None
        _insert_items(conn, playlist_id, user, track_ids, after_item_id=None, at_end=True, auto=auto)
        row = _touch(conn, playlist_id, items_changed=True)
    else:
        row = conn.execute(select(playlists).where(playlists.c.id == playlist_id)).one()
    return playlist_out(conn, row, "owner"), _event(conn, row, "created", user)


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
        return playlist_out(conn, row, "owner"), None
    # Recipients before the change too: someone losing access must hear about it.
    before = _recipients(conn, row.id, row.owner_id, row.visibility)
    if values:
        conn.execute(update(playlists).where(playlists.c.id == playlist_id).values(**values))
    if "rule_json" in values and row.kind == "smart":
        smart.store_smart_items(conn, playlist_id, smart.evaluate_smart(conn, playlist_id, values["rule_json"]))
    if track_ids is not None:
        # Filled anew: the new selection replaces every track.
        conn.execute(delete(playlist_items).where(playlist_items.c.playlist_id == playlist_id))
        _insert_items(conn, playlist_id, user, track_ids, after_item_id=None, at_end=True, auto=True)
    new = _touch(conn, playlist_id, items_changed=track_ids is not None)
    after = _recipients(conn, new.id, new.owner_id, new.visibility)
    rec = "*" if "*" in (before, after) else sorted({*before, *after})
    return playlist_out(conn, new, "owner"), _event(conn, new, "updated", user, rec)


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
    first track again."""
    row, _ = require_playlist(conn, user, playlist_id, "manage")
    if preset is not None and not 1 <= preset <= COVER_PRESETS:
        raise BadRequest(f"preset must be between 1 and {COVER_PRESETS}")
    cover_id = uploaded_cover_id(conn, upload) if upload is not None else None
    # The previous upload is left to the scanner's orphan cleanup.
    conn.execute(update(playlists).where(playlists.c.id == row.id).values(cover_id=cover_id, cover_preset=preset))
    new = _touch(conn, playlist_id, items_changed=False)
    return playlist_out(conn, new, "owner"), _event(conn, new, "updated", user)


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


def _insert_items(conn, playlist_id, user, track_ids, after_item_id, at_end, auto=False) -> list[int]:
    track_ids = _existing_track_ids(conn, track_ids)
    if not track_ids:
        return []
    count = conn.execute(
        select(func.count()).select_from(playlist_items).where(playlist_items.c.playlist_id == playlist_id)
    ).scalar_one()
    if count + len(track_ids) > MAX_ITEMS:
        raise BadRequest(f"a playlist can hold at most {MAX_ITEMS} tracks")
    positions = _slot(conn, playlist_id, after_item_id, at_end, len(track_ids))
    ts = now_ms()
    result = conn.execute(
        insert(playlist_items).returning(playlist_items.c.id, sort_by_parameter_order=True),
        [
            {
                "playlist_id": playlist_id,
                "track_id": t,
                "position": p,
                "added_by": user.id,
                "added_at": ts,
                "auto": auto,
            }
            for t, p in zip(track_ids, positions, strict=True)
        ],
    )
    return [r.id for r in result]


def add_items(
    conn: Connection,
    user: User,
    playlist_id: int,
    track_ids: list[int],
    *,
    after_item_id: int | None = None,
    at_end: bool = True,
    if_version: int | None = None,
):
    if not track_ids:
        raise BadRequest("track_ids must not be empty")
    if len(track_ids) > MAX_ADD:
        raise BadRequest(f"at most {MAX_ADD} tracks per request")
    row, _ = require_playlist(conn, user, playlist_id, "edit")
    _not_fixed(row)
    _check_version(row, if_version)
    item_ids = _insert_items(conn, playlist_id, user, track_ids, after_item_id, at_end)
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
