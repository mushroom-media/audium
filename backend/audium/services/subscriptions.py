"""Saved auto-playlists and mixes: "save" subscribes to the playlist audium made instead of copying
its tracks. A subscription shows with the user's own playlists, follows the auto-playlist when it is
made anew (name, cover, tracks) and cannot be edited. It is kept by the playlist's key, so it does
not vanish silently when the playlist is hidden, deleted or empty: it then shows as not available
until the user removes it.
"""

from sqlalchemy import Connection, delete, select

from audium.db.dialect import insert_for
from audium.db.schema import auto_playlist_subscriptions, auto_playlists
from audium.i18n import user_language
from audium.services import auto as auto_service
from audium.services.users import User
from audium.util import now_ms


def subscribe(conn: Connection, user: User, auto_id: int) -> None:
    row = auto_service.get_visible(conn, user, auto_id)  # NotFound for what the user cannot see
    stmt = insert_for(conn, auto_playlist_subscriptions).values(
        user_id=user.id, key=row.key, name=row.name, created_at=now_ms()
    )
    conn.execute(stmt.on_conflict_do_nothing(index_elements=["user_id", "key"]))


def unsubscribe(conn: Connection, user: User, key: str) -> None:
    conn.execute(
        delete(auto_playlist_subscriptions).where(
            auto_playlist_subscriptions.c.user_id == user.id, auto_playlist_subscriptions.c.key == key
        )
    )


def is_subscribed(conn: Connection, user: User, key: str) -> bool:
    return (
        conn.execute(
            select(auto_playlist_subscriptions.c.key).where(
                auto_playlist_subscriptions.c.user_id == user.id, auto_playlist_subscriptions.c.key == key
            )
        ).first()
        is not None
    )


def list_subscriptions(conn: Connection, user: User) -> list[dict]:
    """The user's saved auto-playlists, oldest first, each as it is now (or not available)."""
    subs = conn.execute(
        select(auto_playlist_subscriptions)
        .where(auto_playlist_subscriptions.c.user_id == user.id)
        .order_by(auto_playlist_subscriptions.c.created_at, auto_playlist_subscriptions.c.key)
    ).all()
    if not subs:
        return []
    rows = {
        r.key: r for r in conn.execute(select(auto_playlists).where(auto_playlists.c.key.in_([s.key for s in subs])))
    }
    visible = auto_service.visible_ids(conn, user, [r for r in rows.values()])
    lang = user_language(conn, user.id)
    out = []
    for s in subs:
        row = rows.get(s.key)
        available = row is not None and row.id in visible and row.status != "dismissed" and row.track_count > 0
        entry = {
            "kind": "subscription",
            "key": s.key,
            "auto_id": row.id if available else None,
            "available": available,
            "name": s.name,
            "cover": None,
            "item_count": 0,
            "duration_ms": 0,
        }
        if available:
            english = lang == "en" and not row.name_locked
            entry |= {
                "name": (english and row.name_en) or row.name,
                "cover": (lang == "en" and row.cover_hash_en) or row.cover_hash,
                "item_count": row.track_count,
                "duration_ms": row.duration_ms,
            }
        out.append(entry)
    return out
