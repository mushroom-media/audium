"""The library's totals for the admin pages (tracks, albums, artists, ...).

Counting them takes several passes over all tracks, which is seconds on a big library. They
change only with the library, and every such change bumps the library generation: so the totals
are stored in the database together with the generation they were counted at, and a scan
counts them anew when it ends. The page then reads a finished answer, also after a restart.
"""

import json

from sqlalchemy import Connection, func, select

from audium.api.library_models import LibraryStats
from audium.db.engine import Database
from audium.db.schema import albums, app_state, artists, tracks
from audium.db.state import LIBRARY_GENERATION, get_state, set_state

_KEY = "admin.stats"


def count(conn: Connection) -> LibraryStats:
    present = tracks.c.missing_since.is_(None)
    track_count, duration = conn.execute(
        select(func.count(), func.coalesce(func.sum(tracks.c.duration_ms), 0)).where(present)
    ).one()
    missing = conn.execute(select(func.count()).where(tracks.c.missing_since.is_not(None))).scalar_one()
    album_count = conn.execute(select(func.count()).where(albums.c.track_count > 0)).scalar_one()
    artist_count = conn.execute(
        select(func.count()).where((artists.c.track_count > 0) | (artists.c.album_count > 0))
    ).scalar_one()
    status_rows = conn.execute(
        select(tracks.c.tag_status, func.count()).where(present).group_by(tracks.c.tag_status)
    ).all()
    return LibraryStats(
        tracks=track_count,
        albums=album_count,
        artists=artist_count,
        missing_tracks=missing,
        duration_ms=duration,
        tag_status={s: n for s, n in status_rows},
    )


def _generation_and_raw(conn: Connection) -> tuple[str, str | None]:
    """The library generation and the stored entry in one query (a statement saved on every visit)."""
    rows = dict(
        conn.execute(
            select(app_state.c.key, app_state.c.value).where(app_state.c.key.in_([LIBRARY_GENERATION, _KEY]))
        ).all()
    )
    return rows.get(LIBRARY_GENERATION) or "0", rows.get(_KEY)


def _stored(raw: str | None, generation: str) -> LibraryStats | None:
    if not raw:
        return None
    try:
        saved = json.loads(raw)
        if saved["generation"] != generation:
            return None
        return LibraryStats(**saved["stats"])
    except (ValueError, KeyError, TypeError):
        return None


def current(db: Database) -> LibraryStats:
    """The totals as of now: the stored ones while the library is unchanged, else counted and stored."""
    with db.read() as conn:
        generation, raw = _generation_and_raw(conn)
        stored = _stored(raw, generation)
        if stored is not None:
            return stored
        fresh = count(conn)
    _store(db, generation, fresh)
    return fresh


def refresh(db: Database) -> None:
    """Counts and stores them now (the end of a scan), so the next visit finds them ready."""
    with db.read() as conn:
        generation = get_state(conn, LIBRARY_GENERATION) or "0"
        fresh = count(conn)
    _store(db, generation, fresh)


def _store(db: Database, generation: str, stats: LibraryStats) -> None:
    with db.write() as conn:
        # A change since counting makes this entry stale at once (its generation no longer matches).
        set_state(conn, _KEY, json.dumps({"generation": generation, "stats": stats.model_dump()}))
