"""Bookmarks: where a user wants to continue in a track, mostly an audiobook (Subsonic
createBookmark / getBookmarks / deleteBookmark). One per user and track; saving again moves it."""

from sqlalchemy import Connection, delete, select

from audium.db.dialect import insert_for
from audium.db.schema import bookmarks, tracks
from audium.errors import NotFound
from audium.util import now_ms


def save(conn: Connection, user_id: int, track_id: int, position_ms: int, comment: str | None) -> None:
    if conn.execute(select(tracks.c.id).where(tracks.c.id == track_id)).first() is None:
        raise NotFound("track not found")
    now = now_ms()
    values = {"position_ms": max(0, position_ms), "comment": (comment or "")[:500] or None, "updated_at": now}
    stmt = insert_for(conn, bookmarks).values(user_id=user_id, track_id=track_id, created_at=now, **values)
    conn.execute(stmt.on_conflict_do_update(index_elements=[bookmarks.c.user_id, bookmarks.c.track_id], set_=values))


def listing(conn: Connection, user_id: int) -> list:
    query = select(bookmarks).where(bookmarks.c.user_id == user_id).order_by(bookmarks.c.updated_at.desc())
    return list(conn.execute(query))


def delete_one(conn: Connection, user_id: int, track_id: int) -> None:
    """A bookmark that is not there is already gone: no error."""
    conn.execute(delete(bookmarks).where(bookmarks.c.user_id == user_id, bookmarks.c.track_id == track_id))
