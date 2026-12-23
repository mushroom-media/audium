"""Rewind: a user's year in review, the playlist "Rewind <year>" with their 50 most played tracks.

It comes from the user's own play history, nothing leaves the server. From 6 December the
current year's playlist is made and refreshed once a day until 31 December; the first run of the
new year fills it a last time, after that it stays as it is. That run also makes it if there is
none yet (the server was updated only after the new year). A play counts from half of the
track's length; plays without a measured time (Subsonic apps, older entries) count.

No table of its own: the playlist has kind "rewind" and its year in rule_json, and app_state
remembers per user and year that it was made, so a deleted Rewind does not come back.
"""

import io
import json
from datetime import date, datetime

from sqlalchemy import Connection, func, or_, select

from audium.analysis import charts
from audium.analysis.cover_text import background, draw_text, text_lines
from audium.db.engine import Database
from audium.db.schema import not_audiobook, play_history, tracks, users
from audium.db.state import get_state, set_state
from audium.logging import get_logger
from audium.scanner.covers import CoverStore
from audium.services import playlists as playlist_service
from audium.services import users as user_service

log = get_logger(__name__)

FIRST_DAY = (12, 6)  # month, day: from then on the year has its Rewind
MIN_TRACKS = 20
MAX_TRACKS = 50
_COVER_WIDTH = 512  # for the small line on the cover


def year_start_ms(year: int) -> int:
    """1 January, 0:00 in the server's time zone (TZ)."""
    return int(datetime(year, 1, 1).timestamp() * 1000)


def history_needed_since(today: date) -> int:
    """Plays from then on are not pruned: a Rewind still counts them. In January that includes
    the year before, which is filled a last time then."""
    return year_start_ms(today.year - 1 if today.month == 1 else today.year)


def top_tracks(conn: Connection, user_id: int, year: int) -> list[int]:
    """The most played tracks of the year, at most MAX_TRACKS; ties: listened longer, then later."""
    listened = func.coalesce(play_history.c.listened_ms, tracks.c.duration_ms)
    query = (
        select(play_history.c.track_id)
        .join(tracks, tracks.c.id == play_history.c.track_id)
        .where(
            play_history.c.user_id == user_id,
            play_history.c.played_at >= year_start_ms(year),
            play_history.c.played_at < year_start_ms(year + 1),
            not_audiobook(),
            or_(play_history.c.listened_ms.is_(None), play_history.c.listened_ms * 2 >= tracks.c.duration_ms),
        )
        .group_by(play_history.c.track_id)
        .order_by(
            func.count().desc(),
            func.sum(listened).desc(),
            func.max(play_history.c.played_at).desc(),
            play_history.c.track_id,
        )
        .limit(MAX_TRACKS)
    )
    return [r[0] for r in conn.execute(query)]


def render_cover(year: int) -> bytes:
    img = background((year % 12) / 12, 0.1)
    lines, gaps = text_lines("Rewind", str(year), None, big_title=True, kicker_width=_COVER_WIDTH)
    draw_text(img, lines, gaps)
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


def _update_one(conn: Connection, store: CoverStore, user_id: int, year: int, over: bool) -> str | None:
    """One user's Rewind of one year: "created", "updated" or None (nothing changed)."""
    user = user_service.get_user(conn, user_id)
    key = f"rewind.{user_id}.{year}"
    state = json.loads(get_state(conn, key) or "null")
    # The id of a deleted user can be given to a new one: the note then is not about this account.
    if state and state["user"] != user.created_at:
        state = None
    if state and state["final"]:
        return None
    done = None
    row = playlist_service.find_rewind(conn, user_id, year)
    if state is None or row is not None:  # made before and gone: deleted by the user, it stays so
        track_ids = top_tracks(conn, user_id, year)
        if len(track_ids) >= MIN_TRACKS:
            if row is None:
                cover = store.ingest(render_cover(year))
                if cover is None:  # disk full or not writable: without a note, so it is tried again
                    raise OSError("the cover of the Rewind could not be stored")
                playlist_service.create_rewind(conn, user, year, track_ids, cover)
                done = "created"
            elif playlist_service.refill_rewind(conn, user, row, track_ids):
                done = "updated"
        elif row is None:
            return None  # too little heard (so far): no note, look again next time
    set_state(conn, key, json.dumps({"user": user.created_at, "final": over}))
    return done


def update(db: Database, store: CoverStore, today: date | None = None) -> dict:
    """Make and refresh the Rewinds that are due today; safe to run at any time."""
    today = today or charts.today()
    # (year, the year is over): the running year from FIRST_DAY on, before that the year before.
    due = (today.year, False) if (today.month, today.day) >= FIRST_DAY else (today.year - 1, True)
    with db.read() as conn:
        user_ids = [r[0] for r in conn.execute(select(users.c.id).where(users.c.status == "active"))]
    stats = {"created": 0, "updated": 0}
    for user_id in user_ids:
        try:
            with db.write() as conn:  # short transactions: the API is not kept waiting
                done = _update_one(conn, store, user_id, *due)
        except Exception:  # one user's failure must not leave the others without
            log.exception("rewind.failed", user_id=user_id)
            continue
        if done:
            stats[done] += 1
    if any(stats.values()):
        log.info("rewind.updated", **stats)
    return stats
