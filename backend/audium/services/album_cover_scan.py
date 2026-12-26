"""Covers for albums that have none, from the Cover Art Archive, only for sure matches.

What an album shows, first match wins (`_ALBUM_AGG` in scanner/scan.py): the cover an admin set, the
folder image, the embedded cover, the cover fetched here. A cover that shows up later (a cover.jpg)
replaces the fetched one. Fetched covers live in the cover store, never in the music folder; the
cover is the 500 pixel front image, as in the manual search (services/album_covers.py).

The scan runs only while the setting "album_covers_online" is on (Einstellungen > Schnittstellen, off by
default) and only when an admin starts it or "album_covers_online_auto" runs it for new albums. It takes
a cover only when it is sure which release it is:
1. The album has a MusicBrainz release id in its tags: the front cover of that release, else the one of
   its release group.
2. Without an id: a release search; exactly one hit with score 100, the same title and album artist and
   the same number of tracks as in the library. Anything else: "none", the manual search stays.
Only album title, album artist, number of tracks and ids go out, about one request per second to
musicbrainz.org, and only to musicbrainz.org and coverartarchive.org.

Runs as small jobs on the scan worker. "none" is asked again after NONE_RECHECK_MS or at once when the
tags of the album changed, a failed request after RETRY_MS. An album with a cover of its own, or one whose
fetched cover an admin removed (`locked`), is left alone.
"""

import json
import urllib.parse
from dataclasses import dataclass

from sqlalchemy import Connection, String, and_, cast, func, insert, or_, select, update

from audium.db.engine import Database
from audium.db.schema import album_online_covers, albums, artists, covers
from audium.db.state import bump_library_generation, delete_state, get_state, set_state
from audium.jobs import queue as jobq
from audium.logging import get_logger
from audium.scanner.covers import CoverStore
from audium.scanner.scan import refresh_albums, refresh_artists
from audium.services import album_covers as ac
from audium.services.album_covers import drop_if_unused
from audium.services.server_settings import server_setting
from audium.util import norm, now_ms

log = get_logger(__name__)

SETTING = "album_covers_online"
AUTO_SETTING = "album_covers_online_auto"
RUN_KEY = "album_covers.run"
JOB_QUEUE = "scan"
JOB_TYPE = "album_covers"
BATCH = 5
NONE_RECHECK_MS = 182 * 86_400_000  # about six months
RETRY_MS = 86_400_000
CAA_RELEASE_GROUP_URL = "https://coverartarchive.org/release-group/{mbid}/front-500"
MB_RELEASE_LOOKUP = "https://musicbrainz.org/ws/2/release/{mbid}?fmt=json&inc=release-groups"
HOSTS = ("musicbrainz.org", "coverartarchive.org")

FOUND, NONE, ERROR = "found", "none", "error"
# Why there is no cover ("none"): shown to the admin
NO_ID, AMBIGUOUS, NO_IMAGE, UNUSABLE = "no_id", "ambiguous", "no_image", "unusable"


@dataclass
class Todo:
    id: int
    title: str
    artist: str
    mbid: str | None
    tracks: int
    tags: str


@dataclass
class Outcome:
    status: str
    reason: str | None = None
    mbid: str | None = None
    image: bytes | None = None


# --- switches and what is to do -----------------------------------------------------------------


def enabled(conn: Connection) -> bool:
    return server_setting(conn, SETTING) == "on"


def auto_on(conn: Connection) -> bool:
    return server_setting(conn, AUTO_SETTING) == "on"


def run_state(conn: Connection) -> dict | None:
    raw = get_state(conn, RUN_KEY)
    try:
        data = json.loads(raw) if raw else None
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def active(conn: Connection) -> bool:
    """The job may run by itself: the connection is on, and an admin started a run or new albums are automatic."""
    return enabled(conn) and (auto_on(conn) or run_state(conn) is not None)


def _tags_expr():
    """What the lookup depends on, as text (compared in SQL, so changed tags are noticed without a hash pass)."""
    return (
        albums.c.title
        + "|"
        + func.coalesce(artists.c.name, "")
        + "|"
        + func.coalesce(albums.c.mb_release_id, "")
        + "|"
        + cast(albums.c.track_count, String)
    )


def _joined():
    return albums.outerjoin(album_online_covers, album_online_covers.c.album_id == albums.c.id).outerjoin(
        artists, artists.c.id == albums.c.album_artist_id
    )


def _lacks_cover():
    """No cover of its own: nothing, or only the one fetched here."""
    oc = album_online_covers.c
    return and_(
        albums.c.track_count > 0,
        albums.c.custom_cover_id.is_(None),
        or_(albums.c.cover_id.is_(None), albums.c.cover_id == oc.cover_id),
    )


def _wanted():
    oc = album_online_covers.c
    return and_(_lacks_cover(), or_(oc.album_id.is_(None), oc.locked.is_(False)))


def _due(now: int):
    oc = album_online_covers.c
    return or_(
        oc.album_id.is_(None),
        oc.status.is_(None),
        and_(oc.status == NONE, or_(oc.fetched_at < now - NONE_RECHECK_MS, oc.tags.is_distinct_from(_tags_expr()))),
        and_(oc.status == ERROR, oc.fetched_at < now - RETRY_MS),
        and_(oc.status == FOUND, albums.c.cover_id.is_(None)),  # the fetched cover is gone
    )


def pending(conn: Connection, limit: int, now: int | None = None, only: int | None = None) -> list[Todo]:
    """The albums to look up next (`only`: just this one, if it is to do)."""
    now = now_ms() if now is None else now
    stmt = (
        select(
            albums.c.id,
            albums.c.title,
            artists.c.name,
            albums.c.mb_release_id,
            albums.c.track_count,
            _tags_expr().label("tags"),
        )
        .select_from(_joined())
        .where(_wanted(), _due(now))
        .order_by(albums.c.track_count.desc(), albums.c.id)
        .limit(limit)
    )
    if only is not None:
        stmt = stmt.where(albums.c.id == only)
    return [
        Todo(r.id, r.title, r.name or "", r.mb_release_id or None, r.track_count, r.tags) for r in conn.execute(stmt)
    ]


def count_pending(conn: Connection) -> int:
    return conn.execute(select(func.count()).select_from(_joined()).where(_wanted(), _due(now_ms()))).scalar_one()


def count_missing(conn: Connection) -> int:
    """Albums that show no cover at all now."""
    return conn.execute(
        select(func.count()).select_from(albums).where(albums.c.track_count > 0, albums.c.cover_id.is_(None))
    ).scalar_one()


def progress(conn: Connection) -> dict:
    """The numbers of the run in progress (all 0 without one): albums checked since it began and what came of them."""
    run = run_state(conn)
    out = {"total": 0, "checked": 0, "found": 0, "none": 0, "error": 0}
    if run is None:
        return out
    oc = album_online_covers.c

    def n(*where) -> int:
        return conn.execute(
            select(func.count()).select_from(album_online_covers).where(oc.fetched_at >= run["started"], *where)
        ).scalar_one()

    out |= {"total": int(run.get("total", 0)), "found": n(oc.status == FOUND), "none": n(oc.status == NONE)}
    out["error"] = n(oc.status == ERROR)
    out["checked"] = out["found"] + out["none"] + out["error"]
    out["total"] = max(out["total"], out["checked"])
    return out


def missing_list(conn: Connection, limit: int, offset: int) -> tuple[int, list]:
    """The albums without a cover, with what the scan found out about each."""
    oc = album_online_covers.c
    where = and_(albums.c.track_count > 0, albums.c.cover_id.is_(None))
    total = conn.execute(select(func.count()).select_from(albums).where(where)).scalar_one()
    rows = conn.execute(
        select(albums.c.id, albums.c.title, artists.c.name, oc.status, oc.reason, oc.locked)
        .select_from(_joined())
        .where(where)
        .order_by(albums.c.title_sort, albums.c.id)
        .limit(limit)
        .offset(offset)
    ).all()
    return total, list(rows)


# --- the net ------------------------------------------------------------------------------------


def http_get(url: str) -> bytes | None:
    """ac.http_get for the two hosts of this scan only."""
    if (urllib.parse.urlsplit(url).hostname or "") not in HOSTS:
        raise ValueError("host not allowed")
    return ac.http_get(url)


def _front(fetch, url: str) -> bytes | None:
    image = fetch(url)
    return image if image and len(image) <= ac.MAX_IMAGE_BYTES else None


def _cover_of_release(fetch, mbid: str) -> bytes | None:
    """The front cover of the release, else the one of its release group."""
    quoted = urllib.parse.quote(mbid)
    image = _front(fetch, ac.CAA_FRONT_URL.format(mbid=quoted))
    if image:
        return image
    data = ac.mb_get_url(fetch, MB_RELEASE_LOOKUP.format(mbid=quoted))
    group = data.get("release-group") if isinstance(data, dict) else None
    group_id = group.get("id") if isinstance(group, dict) else None
    if isinstance(group_id, str):
        return _front(fetch, CAA_RELEASE_GROUP_URL.format(mbid=urllib.parse.quote(group_id)))
    return None


def _credit(release: dict) -> str:
    return "".join(
        (c.get("name") or "") + (c.get("joinphrase") or "")
        for c in release.get("artist-credit") or []
        if isinstance(c, dict)
    )


def search_sure_release(todo: Todo, fetch) -> tuple[str | None, str | None]:
    """(release id, None) for the one sure hit, else (None, reason)."""
    query = f"release:{ac._quote(todo.title)}"
    if todo.artist.strip():
        query += f" AND artist:{ac._quote(todo.artist)}"
    data = ac._mb_get(fetch, {"query": query, "fmt": "json", "limit": ac.MAX_CANDIDATES})
    same = [
        r
        for r in (data.get("releases", []) if isinstance(data, dict) else [])
        if isinstance(r, dict)
        and isinstance(r.get("id"), str)
        and r.get("score") == 100
        and norm(r.get("title") or "") == norm(todo.title)
        and norm(_credit(r)) == norm(todo.artist)
    ]
    if not same:
        return None, NO_ID
    if len(same) > 1 or same[0].get("track-count") != todo.tracks:
        return None, AMBIGUOUS
    return same[0]["id"], None


def look_up(todo: Todo, fetch=None) -> Outcome:
    """Everything between the album and a cover. Raises on a failed request (the caller says "error")."""
    fetch = fetch or http_get
    mbid, reason = (todo.mbid, None) if todo.mbid else search_sure_release(todo, fetch)
    if mbid is None:
        return Outcome(NONE, reason)
    image = _cover_of_release(fetch, mbid)
    if image is None:
        return Outcome(NONE, NO_IMAGE, mbid)
    return Outcome(FOUND, None, mbid, image)


# --- storing -------------------------------------------------------------------------------------


def _row(conn: Connection, album_id: int):
    return conn.execute(select(album_online_covers).where(album_online_covers.c.album_id == album_id)).first()


def _save_row(conn: Connection, album_id: int, **values) -> None:
    if _row(conn, album_id) is None:
        conn.execute(insert(album_online_covers).values(album_id=album_id, **values))
    else:
        conn.execute(update(album_online_covers).where(album_online_covers.c.album_id == album_id).values(**values))


def _refreshed(conn: Connection, album_id: int) -> None:
    artist_id = conn.execute(select(albums.c.album_artist_id).where(albums.c.id == album_id)).scalar()
    refresh_albums(conn, {album_id})
    if artist_id is not None:
        refresh_artists(conn, {artist_id})  # an artist without a picture shows an album cover
    bump_library_generation(conn)


def save(conn: Connection, todo: Todo, outcome: Outcome, rendered: tuple[str, int, int] | None) -> list[str]:
    """Remember what the lookup found. A failed request keeps the last cover. Returns hashes of covers to delete."""
    old = _row(conn, todo.id)
    values: dict = {"status": outcome.status, "reason": outcome.reason, "tags": todo.tags, "fetched_at": now_ms()}
    if outcome.mbid:
        values["mbid"] = outcome.mbid
    gone: int | None = None
    if outcome.status == FOUND and rendered is not None:
        digest, width, height = rendered
        cover_id = conn.execute(select(covers.c.id).where(covers.c.hash == digest)).scalar()
        if cover_id is None:
            cover_id = conn.execute(
                insert(covers).values(hash=digest, source="online", width=width, height=height, created_at=now_ms())
            ).inserted_primary_key[0]
        values["cover_id"] = cover_id
        gone = old.cover_id if old and old.cover_id != cover_id else None
    _save_row(conn, todo.id, **values)
    _refreshed(conn, todo.id)
    dropped = drop_if_unused(conn, gone) if gone is not None else None
    return [dropped] if dropped else []


def run_batch(db: Database, store: CoverStore, batch: int = BATCH, only: int | None = None, fetch=None) -> dict:
    """Look up the next `batch` albums (or just `only`). The requests run outside of any transaction."""
    fetch = fetch or http_get
    with db.read() as conn:
        todo = pending(conn, batch, only=only)
    stats = {"albums": 0, "found": 0, "none": 0, "errors": 0}
    for t in todo:
        rendered = None
        try:
            outcome = look_up(t, fetch)
            if outcome.status == FOUND:
                rendered = store.ingest(outcome.image)
                if rendered is None:
                    outcome = Outcome(NONE, UNUSABLE, outcome.mbid)
        except Exception as e:  # network, HTTP 429/5xx, bad JSON: try again later
            log.warning("album_covers.request_failed", album=t.title, error=str(e))
            outcome = Outcome(ERROR)
        with db.write() as conn:
            dropped = save(conn, t, outcome, rendered)
        for digest in dropped:
            store.delete(digest)
        stats["albums"] += 1
        stats["found"] += outcome.status == FOUND
        stats["none"] += outcome.status == NONE
        stats["errors"] += outcome.status == ERROR
    with db.read() as conn:
        stats["left"] = count_pending(conn)
    return stats


# --- starting it ---------------------------------------------------------------------------------


def enqueue(conn: Connection, delay_ms: int = 0, follow_up: bool = False, only: int | None = None) -> int:
    key = f"album-covers:{only}" if only is not None else "album-covers"
    if follow_up:
        key = f"album-covers:next:{now_ms()}"  # not the running job's own key, or nothing would be queued
    payload = {"only": only} if only is not None else None
    return jobq.enqueue(conn, JOB_QUEUE, JOB_TYPE, payload, dedupe_key=key, delay_ms=delay_ms)


def start(conn: Connection, full: bool = False) -> None:
    """An admin starts the scan: all albums still to do, failed ones again at once. `full` asks again for
    the albums with "none" too. Runs until nothing is left (or an admin cancels it)."""
    oc = album_online_covers.c
    conn.execute(update(album_online_covers).where(oc.status == ERROR).values(fetched_at=0))
    if full:
        conn.execute(update(album_online_covers).where(oc.status == NONE).values(status=None))
    set_state(conn, RUN_KEY, json.dumps({"started": now_ms(), "total": count_pending(conn)}))
    if enabled(conn):
        enqueue(conn)


def stop(conn: Connection) -> None:
    """The run is done, an admin cancelled it, or the connection went off."""
    delete_state(conn, RUN_KEY)


def running(conn: Connection) -> bool:
    return enabled(conn) and (
        (run_state(conn) is not None and count_pending(conn) > 0) or jobq.has_active(conn, JOB_QUEUE, JOB_TYPE)
    )


# --- by hand ------------------------------------------------------------------------------------


def remove_fetched(conn: Connection, album_id: int) -> str | None:
    """An admin removes the cover fetched here: the album is locked, or the next run would bring it back.
    Returns the hash of the image if nothing else uses it. None if the album has no fetched cover."""
    row = _row(conn, album_id)
    if row is None or row.cover_id is None:
        return None
    _save_row(conn, album_id, cover_id=None, locked=True)
    _refreshed(conn, album_id)
    return drop_if_unused(conn, row.cover_id)
