"""Bookmarks: where a user wants to continue in a track, mostly an audiobook (Subsonic
createBookmark / getBookmarks / deleteBookmark). One per user and track; saving again moves it."""

from sqlalchemy import Connection, delete, select

from audium.db.dialect import insert_for
from audium.db.schema import albums, bookmarks, tracks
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


def continue_listening(conn: Connection, user_id: int, limit: int = 12) -> list[dict]:
    """The audiobooks a user has started, the one listened to last first: per book the place of its
    newest bookmark. Books whose track is gone from the library are left out."""
    query = (
        select(bookmarks.c.track_id, bookmarks.c.position_ms, bookmarks.c.updated_at, tracks.c.album_id)
        .join(tracks, tracks.c.id == bookmarks.c.track_id)
        .join(albums, albums.c.id == tracks.c.album_id)
        .where(bookmarks.c.user_id == user_id, albums.c.kind == "audiobook", tracks.c.missing_since.is_(None))
        .order_by(bookmarks.c.updated_at.desc())
    )
    seen: set[int] = set()
    out = []
    for r in conn.execute(query):
        if r.album_id in seen:
            continue
        seen.add(r.album_id)
        out.append(
            {"album_id": r.album_id, "track_id": r.track_id, "position_ms": r.position_ms, "updated_at": r.updated_at}
        )
        if len(out) >= limit:
            break
    return out
