"""Audiobooks: which albums are one, and their chapters.

An album is an audiobook when one of its present tracks lies in a library folder marked as
audiobooks, is an `.m4b` file or has the genre Audiobook (the genre list also knows "Hörbuch").
The scan works this out for every album it touches; an admin can overrule it per album, and the
scan then leaves that album alone (`albums.kind_manual`)."""

from collections.abc import Iterable

from sqlalchemy import Connection, bindparam, select, text, update

from audium.analysis import genres as genre_norm
from audium.db.schema import albums, chapters, library_roots, tracks
from audium.db.state import bump_library_generation
from audium.errors import BadRequest, NotFound

MUSIC = "music"
AUDIOBOOK = "audiobook"
KINDS = (MUSIC, AUDIOBOOK)
AUDIOBOOK_EXTENSION = ".m4b"

_CHUNK = 500

# Only albums with a present track are decided: an album whose files are all missing keeps its kind.
_REFRESH_KINDS = f"""
    UPDATE albums SET kind = CASE WHEN EXISTS (
        SELECT 1 FROM tracks t JOIN library_roots r ON r.id = t.root_id
        WHERE t.album_id = albums.id AND t.missing_since IS NULL AND (
            r.kind = '{AUDIOBOOK}'
            OR lower(t.rel_path) LIKE '%{AUDIOBOOK_EXTENSION}'
            OR EXISTS (SELECT 1 FROM track_genres tg JOIN genres g ON g.id = tg.genre_id
                       WHERE tg.track_id = t.id AND g.slug = :genre)
        )
    ) THEN '{AUDIOBOOK}' ELSE '{MUSIC}' END
    WHERE NOT kind_manual
      AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = albums.id AND t.missing_since IS NULL)
"""


def refresh_kinds(conn: Connection, ids: Iterable[int] | None = None) -> None:
    """Sets `kind` of the albums with `ids` (all with None) that no admin decided by hand."""
    params = {"genre": genre_norm.slug("Audiobook")}
    if ids is None:
        conn.execute(text(_REFRESH_KINDS), params)
        return
    stmt = text(_REFRESH_KINDS + " AND id IN :ids").bindparams(bindparam("ids", expanding=True))
    ordered = sorted(ids)
    for start in range(0, len(ordered), _CHUNK):
        conn.execute(stmt, {**params, "ids": ordered[start : start + _CHUNK]})


def check_kind(kind: str) -> str:
    if kind not in KINDS:
        raise BadRequest(f"kind must be one of: {', '.join(KINDS)}")
    return kind


def set_album_kind(conn: Connection, album_id: int, kind: str | None) -> str:
    """An admin's decision: `kind` for this album, or None to give it back to the scan's detection."""
    if conn.execute(select(albums.c.id).where(albums.c.id == album_id)).first() is None:
        raise NotFound("album not found")
    if kind is None:
        conn.execute(update(albums).where(albums.c.id == album_id).values(kind_manual=False))
        refresh_kinds(conn, [album_id])
    else:
        conn.execute(update(albums).where(albums.c.id == album_id).values(kind=check_kind(kind), kind_manual=True))
    bump_library_generation(conn)
    return conn.execute(select(albums.c.kind).where(albums.c.id == album_id)).scalar_one()


def set_root_kind(conn: Connection, root_id: int, kind: str) -> None:
    """Marks a library folder as music or audiobooks and re-decides its albums right away."""
    conn.execute(update(library_roots).where(library_roots.c.id == root_id).values(kind=check_kind(kind)))
    ids = [r[0] for r in conn.execute(select(tracks.c.album_id).where(tracks.c.root_id == root_id).distinct())]
    refresh_kinds(conn, ids)
    bump_library_generation(conn)


def track_chapters(conn: Connection, track_id: int) -> list[dict]:
    """Chapters of a track in order; empty when the file has none (the track is then the chapter)."""
    rows = conn.execute(select(chapters).where(chapters.c.track_id == track_id).order_by(chapters.c.position)).all()
    return [{"position": r.position, "title": r.title, "start_ms": r.start_ms, "end_ms": r.end_ms} for r in rows]
