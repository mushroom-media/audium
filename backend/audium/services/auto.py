"""Auto-playlists as seen by users and managed by the admin.

Visibility (decided in phase 0):
- the admin sees everything: suggestions, published and dismissed playlists
- users see published playlists with access "all", or "restricted" when they are listed
- "admin_only" and unpublished playlists are invisible to users (404)
Users cannot change auto-playlists; saving one subscribes to it (services/subscriptions.py), and
its tracks can be added to a playlist of their own. "freeze" (a copy) stays for older apps.

The admin can give a generated playlist a cover of its own, for every user and in every language
(auto_playlist_custom_covers): by key, so it stays when the playlist is generated anew. Not mixes:
they are made anew all the time and keep their generated cover.
"""

import json
from datetime import date

from sqlalchemy import Connection, delete, func, insert, select, update

from audium.analysis import autoplaylists, charts, rules
from audium.db.schema import (
    auto_playlist_access,
    auto_playlist_custom_covers,
    auto_playlist_items,
    auto_playlist_missing,
    auto_playlists,
    covers,
    playlists,
    tracks,
)
from audium.errors import BadRequest, NotFound
from audium.i18n import user_language
from audium.services import playlists as playlist_service
from audium.services.library import track_item, track_select
from audium.services.users import User
from audium.util import now_ms

STATUSES = ("suggested", "published", "dismissed")
ACCESS = ("all", "restricted", "admin_only")
# Mixes (autoplaylists._cluster_specs, _sound_cluster_specs, list_mixes): made anew all the time,
# so they keep the cover audium makes for them.
MIX_PREFIXES = ("cluster:", "sound:", "listmix:")


def cover_changeable(key: str) -> bool:
    """Whether the admin can give the playlist a cover of its own (not for mixes)."""
    return not key.startswith(MIX_PREFIXES)


def with_custom_cover():
    """auto_playlists rows with the admin's cover (custom_cover: its hash, custom_preset), in the
    same statement: lists of auto-playlists stay one query."""
    return select(
        auto_playlists,
        covers.c.hash.label("custom_cover"),
        auto_playlist_custom_covers.c.preset.label("custom_preset"),
    ).select_from(
        auto_playlists.outerjoin(
            auto_playlist_custom_covers, auto_playlist_custom_covers.c.key == auto_playlists.c.key
        ).outerjoin(covers, covers.c.id == auto_playlist_custom_covers.c.cover_id)
    )


def cover_of(row, lang: str) -> str | None:
    """The cover a user sees: the admin's (one for all languages), else the generated one in the
    user's language. `row` from with_custom_cover()."""
    return row.custom_cover or (lang == "en" and row.cover_hash_en) or row.cover_hash


def _access_lists(conn: Connection, ids: list[int] | None = None) -> dict[int, list[int]]:
    """Users with access per restricted auto-playlist (all of them, or those with `ids`)."""
    q = select(auto_playlist_access.c.auto_playlist_id, auto_playlist_access.c.user_id).order_by(
        auto_playlist_access.c.user_id
    )
    if ids is not None:
        q = q.where(auto_playlist_access.c.auto_playlist_id.in_(ids))
    out: dict[int, list[int]] = {}
    for auto_id, user_id in conn.execute(q):
        out.setdefault(auto_id, []).append(user_id)
    return out


def _can_view(user: User, row, access: dict[int, list[int]]) -> bool:
    if user.is_admin:
        return True
    if row.status != "published":
        return False
    if row.access == "all":
        return True
    if row.access == "restricted":
        return user.id in access.get(row.id, ())
    return False


def _get(conn: Connection, user: User, auto_id: int):
    row = conn.execute(with_custom_cover().where(auto_playlists.c.id == auto_id)).first()
    if row is None or not _can_view(user, row, _access_lists(conn, [auto_id])):
        raise NotFound("auto-playlist not found")
    return row


def get_visible(conn: Connection, user: User, auto_id: int):
    """The playlist row if the user can see it, else NotFound."""
    return _get(conn, user, auto_id)


def visible_ids(conn: Connection, user: User, rows: list) -> set[int]:
    """The ids among the given auto_playlists rows that the user can see."""
    access = _access_lists(conn, [r.id for r in rows])
    return {r.id for r in rows if _can_view(user, r, access)}


def require(conn: Connection, auto_id: int):
    """The playlist row for the admin (any status), or NotFound."""
    row = conn.execute(select(auto_playlists).where(auto_playlists.c.id == auto_id)).first()
    if row is None:
        raise NotFound("auto-playlist not found")
    return row


def _origin(row) -> str:
    """Where a playlist's tracks come from: tags (genre/year tags of the files), features (measured
    tempo, energy, ...), styles (the sound recognition model) or a custom rule."""
    if row.generator == "custom":
        return "custom"
    if row.generator in ("chart", "listmix"):
        return "lists"
    if row.generator in ("rule", "cluster"):
        return "features"
    return "styles" if row.generator == "sound" or row.key.startswith("style:") else "tags"


def _out(
    row, admin: bool, access: dict[int, list[int]], lang: str, seasons: dict[str, charts.Season], today: date
) -> dict:
    # The generator writes name and description in German and English; a name the admin gave
    # (name_locked) and the admin's own playlists have one text for everybody.
    english = lang == "en" and not row.name_locked
    out = {
        "id": row.id,
        "key": row.key,
        "generator": row.generator,
        "origin": _origin(row),
        # Stored by the generator: counting per request took seconds in big libraries.
        "detected_tracks": row.detected_tracks,
        "list_size": row.list_size,
        "name": (english and row.name_en) or row.name,
        "description": (english and row.description_en) or row.description,
        "track_count": row.track_count,
        "duration_ms": row.duration_ms,
        # Auto-playlists have their own cover in each language (analysis/auto_covers.py, chart_covers.py),
        # unless the admin gave them one.
        "cover": cover_of(row, lang),
        "generated_at": row.generated_at,
        "rule": json.loads(row.rule_json) if row.rule_json else None,
    }
    # A list with a season (Christmas songs, ...) is suggested only then; search finds it all year.
    season = seasons.get(row.key)
    out["season"] = season.out() if season else None
    out["in_season"] = season.contains(today) if season else None
    if admin:
        out["status"] = row.status
        out["access"] = row.access
        out["user_ids"] = access.get(row.id, [])
        out["custom_cover"] = row.custom_cover is not None
        out["cover_preset"] = row.custom_preset
        out["cover_changeable"] = cover_changeable(row.key)
    return out


def list_auto(conn: Connection, user: User, status: str | None = None) -> list[dict]:
    q = with_custom_cover()
    if status:
        if status not in STATUSES:
            raise BadRequest("status must be suggested, published or dismissed")
        q = q.where(auto_playlists.c.status == status)
    elif not user.is_admin:
        q = q.where(auto_playlists.c.status == "published")
    order = {"rule": 0, "cluster": 1, "listmix": 1, "sound": 1, "custom": 2, "family": 3, "tag": 3}
    access = _access_lists(conn)
    rows = [r for r in conn.execute(q) if _can_view(user, r, access)]
    rows.sort(key=lambda r: (order.get(r.generator, 9), r.key.startswith("genre-decade"), -r.track_count, r.name))
    lang = user_language(conn, user.id)
    seasons, today = charts.seasons(), charts.today()
    return [_out(r, user.is_admin, access, lang, seasons, today) for r in rows]


def get_auto(conn: Connection, user: User, auto_id: int) -> dict:
    row = _get(conn, user, auto_id)
    lang = user_language(conn, user.id)
    return _out(row, user.is_admin, _access_lists(conn, [auto_id]), lang, charts.seasons(), charts.today())


def list_items(conn: Connection, user: User, auto_id: int, limit: int, offset: int):
    row = _get(conn, user, auto_id)
    stmt = (
        track_select()
        .add_columns(auto_playlist_items.c.reason, auto_playlist_items.c.rank)
        .join(auto_playlist_items, auto_playlist_items.c.track_id == tracks.c.id)
        .where(auto_playlist_items.c.auto_playlist_id == auto_id)
        .order_by(auto_playlist_items.c.rank)
    )
    if row.generator != "chart":
        rows = conn.execute(stmt.limit(limit).offset(offset)).all()
        # Why a track is in there is for the admin only ("Warum?" column); everybody else sees the list.
        return [{"reason": r.reason if user.is_admin else None, "track": track_item(r)} for r in rows], row.track_count
    # A playlist from a list: the whole list in its order, the entries the library lacks in
    # between (track null). The note (the year of a chart, ...) is for everybody here.
    found = [(r.rank, {"reason": r.reason, "track": track_item(r)}) for r in conn.execute(stmt)]
    missing = [
        (m.rank, {"reason": m.note, "track": None, "missing": {"artist": m.artist, "title": m.title}})
        for m in conn.execute(select(auto_playlist_missing).where(auto_playlist_missing.c.auto_playlist_id == auto_id))
    ]
    merged = [item for _rank, item in sorted(found + missing, key=lambda x: x[0])]
    return merged[offset : offset + limit], len(merged)


def track_ids(conn: Connection, user: User, auto_id: int) -> list[int]:
    _get(conn, user, auto_id)
    return [
        r[0]
        for r in conn.execute(
            select(auto_playlist_items.c.track_id)
            .join(tracks, tracks.c.id == auto_playlist_items.c.track_id)
            .where(auto_playlist_items.c.auto_playlist_id == auto_id, tracks.c.missing_since.is_(None))
            .order_by(auto_playlist_items.c.rank)
        )
    ]


def freeze(conn: Connection, user: User, auto_id: int, name: str | None):
    """Save the current tracks as the user's own playlist (kind frozen_auto)."""
    row = _get(conn, user, auto_id)
    track_ids = [
        r[0]
        for r in conn.execute(
            select(auto_playlist_items.c.track_id)
            .where(auto_playlist_items.c.auto_playlist_id == auto_id)
            .order_by(auto_playlist_items.c.rank)
        )
    ]
    out, event = playlist_service.create_playlist(
        conn, user, name or row.name, row.description, "private", track_ids, auto_items=True
    )
    conn.execute(update(playlists).where(playlists.c.id == out["id"]).values(kind="frozen_auto"))
    out["kind"] = "frozen_auto"
    return out, event


# --- admin ---------------------------------------------------------------------------------


def admin_update(
    conn: Connection,
    auto_id: int,
    *,
    name: str | None,
    description: str | None,
    status: str | None,
    access: str | None,
    user_ids: list[int] | None,
    rule: dict | None,
) -> None:
    row = conn.execute(select(auto_playlists).where(auto_playlists.c.id == auto_id)).first()
    if row is None:
        raise NotFound("auto-playlist not found")
    values: dict = {"updated_at": now_ms()}
    if name is not None:
        clean = " ".join(name.split())[:200]
        if not clean:
            raise BadRequest("name must not be empty")
        values.update(name=clean, name_locked=True)  # the generator keeps the admin's name
    if description is not None:
        values["description"] = description.strip()[:2000] or None
        values["description_en"] = None  # the admin's text, for everybody
    if status is not None:
        if status not in STATUSES:
            raise BadRequest("status must be suggested, published or dismissed")
        values["status"] = status
    if access is not None:
        if access not in ACCESS:
            raise BadRequest("access must be all, restricted or admin_only")
        values["access"] = access
    if rule is not None:
        if row.generator != "custom":
            raise BadRequest("only custom auto-playlists have an editable rule")
        values["rule_json"] = json.dumps(rules.validate(rule))
    conn.execute(update(auto_playlists).where(auto_playlists.c.id == auto_id).values(**values))
    if rule is not None:
        autoplaylists.refresh_custom(conn, auto_id)
    if user_ids is not None:
        conn.execute(delete(auto_playlist_access).where(auto_playlist_access.c.auto_playlist_id == auto_id))
        if user_ids:
            conn.execute(
                insert(auto_playlist_access),
                [{"auto_playlist_id": auto_id, "user_id": u} for u in sorted(set(user_ids))],
            )
    if status == "dismissed":
        conn.execute(delete(auto_playlist_items).where(auto_playlist_items.c.auto_playlist_id == auto_id))
        conn.execute(update(auto_playlists).where(auto_playlists.c.id == auto_id).values(track_count=0))


def admin_create(conn: Connection, name: str, description: str | None, rule: dict, access: str) -> int:
    rule = rules.validate(rule)
    if access not in ACCESS:
        raise BadRequest("access must be all, restricted or admin_only")
    clean = " ".join(name.split())[:200]
    if not clean:
        raise BadRequest("name must not be empty")
    ts = now_ms()
    next_id = conn.execute(select(func.coalesce(func.max(auto_playlists.c.id), 0) + 1)).scalar_one()
    auto_id = conn.execute(
        insert(auto_playlists).values(
            key=f"custom:{next_id}:{ts}",
            generator="custom",
            name=clean,
            name_locked=True,
            description=(description or "").strip() or None,
            rule_json=json.dumps(rule),
            status="published",
            access=access,
            created_at=ts,
            updated_at=ts,
        )
    ).inserted_primary_key[0]
    autoplaylists.refresh_custom(conn, auto_id)  # filled right away, not at the next generator run
    return auto_id


def admin_delete(conn: Connection, auto_id: int) -> None:
    """Custom playlists are deleted; generated ones are dismissed so they do not come back."""
    row = conn.execute(select(auto_playlists).where(auto_playlists.c.id == auto_id)).first()
    if row is None:
        raise NotFound("auto-playlist not found")
    if row.generator == "custom":
        conn.execute(delete(auto_playlists).where(auto_playlists.c.id == auto_id))
        # Its key never comes back; the image itself is left to the scanner's orphan cleanup.
        conn.execute(delete(auto_playlist_custom_covers).where(auto_playlist_custom_covers.c.key == row.key))
    else:
        admin_update(
            conn, auto_id, name=None, description=None, status="dismissed", access=None, user_ids=None, rule=None
        )


def set_custom_cover(conn: Connection, auto_id: int, rendered: tuple[str, int, int], preset: int | None) -> None:
    """The admin's cover for a generated playlist (not a mix), for everybody: an uploaded image,
    already rendered by the cover store (hash, width, height). `preset`: the built-in design
    (1..COVER_PRESETS) the web UI drew it from, so the picker can show it as chosen."""
    row = require(conn, auto_id)
    if not cover_changeable(row.key):
        raise BadRequest("mixes are made anew all the time and keep their own cover")
    if preset is not None and not 1 <= preset <= playlist_service.COVER_PRESETS:
        raise BadRequest(f"preset must be between 1 and {playlist_service.COVER_PRESETS}")
    values = {
        "cover_id": playlist_service.uploaded_cover_id(conn, rendered),
        "preset": preset,
        "updated_at": now_ms(),
    }
    # The previous image is left to the scanner's orphan cleanup, like a playlist's.
    changed = conn.execute(
        update(auto_playlist_custom_covers).where(auto_playlist_custom_covers.c.key == row.key).values(**values)
    ).rowcount
    if not changed:
        conn.execute(insert(auto_playlist_custom_covers).values(key=row.key, **values))


def clear_custom_cover(conn: Connection, auto_id: int) -> None:
    """Back to the cover audium makes for the playlist."""
    row = require(conn, auto_id)
    conn.execute(delete(auto_playlist_custom_covers).where(auto_playlist_custom_covers.c.key == row.key))
