"""Pictures of artists: from Wikimedia Commons, only for sure matches, or by an admin's hand.

What an artist shows, first match wins (`artists.own_cover_id`, scanner/scan.py `_OWN_COVER`):
an admin's upload, artist.jpg in the artist folder, the picture from Wikimedia Commons; nothing
at all once an admin removed it (`artist_images.locked`); and without any of these the viewer
may see the newest album cover. The music folder is never written to: pictures live in the cover store.

The lookup runs only while both connections are on (server settings "musicbrainz_artists" and
"wikimedia_images", Einstellungen > Schnittstellen, off by default) and only when an admin starts it
by hand or the setting "wikimedia_images_auto" runs it for new artists. It never searches pictures by
name. It first makes the artist certain, then takes the picture that belongs to him:
1. the MusicBrainz id from the tags; without one the name is looked up at MusicBrainz and taken only
   if exactly one artist of exactly that name exists whose releases the library confirms (two of the
   library's album titles, or its only one, are among them). Namesakes the albums do not tell apart:
   no match.
2. MusicBrainz names the artist's Wikidata item (the same answer as genres and country, see
   artist_musicbrainz.py); Wikidata names the picture (P18); Commons gives the file with the author and
   the licence. Only a free licence (CC BY, CC BY-SA, CC0, public domain) and at least 300 pixels are taken;
   author and licence are kept and shown next to the picture.
Nothing sure: "none", the album cover stays. Only ids and file names go out, about one request per second.

Runs as small jobs on the scan worker (BATCH artists per job, most tracks first). "none" is asked
again after NONE_RECHECK_MS, a failed request after RETRY_MS, an artist whose MusicBrainz id in the
tags changed at once. An artist with an uploaded picture, an artist.jpg or a removal is left alone.
"""

import time
from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import Connection, and_, func, insert, or_, select, update

from audium.db.engine import Database
from audium.db.schema import albums, artist_images, artist_musicbrainz, artists, covers
from audium.db.state import bump_library_generation, delete_state, get_state, set_state
from audium.errors import NotFound
from audium.i18n import tr
from audium.jobs import queue as jobq
from audium.logging import get_logger
from audium.scanner.covers import CoverResult, CoverStore
from audium.scanner.scan import refresh_artists
from audium.services import artist_musicbrainz as mb
from audium.services import wikimedia
from audium.services.album_covers import drop_if_unused
from audium.services.server_settings import server_setting
from audium.services.similar_artists import MB_URL, get_json, mbid_of
from audium.util import norm, now_ms

log = get_logger(__name__)

SETTING = "wikimedia_images"
AUTO_SETTING = "wikimedia_images_auto"
RUN_KEY = "artist_images.run"
JOB_QUEUE = "scan"
JOB_TYPE = "artist_images"
BATCH = 5
NONE_RECHECK_MS = 182 * 86_400_000  # about six months: the services grow
RETRY_MS = 86_400_000
PAUSE_S = 1.1  # about one request per second, MusicBrainz asks for it
CANDIDATES = 5
RELEASE_GROUPS = 100
NEEDED_TITLES = 2  # titles of the library that a MusicBrainz artist must have (fewer if the library has fewer)
MB_RELEASE_GROUPS = "https://musicbrainz.org/ws/2/release-group"

FOUND, NONE, ERROR = "found", "none", "error"
# Why there is no picture ("none"): shown to the admin
NO_MBID, NO_WIKIDATA, NO_IMAGE, UNUSABLE = "no_mbid", "no_wikidata", "no_image", "unusable"


@dataclass
class Todo:
    id: int
    name: str
    tag: str | None  # artists.mb_artist_id as it is in the tags
    mb_wikidata: str | None  # what the MusicBrainz job knows: valid only with `mb_known`
    mb_mbid: str | None
    mb_known: bool  # the MusicBrainz answer is complete and current (status ok, current version)


@dataclass
class Outcome:
    status: str
    reason: str | None = None
    mbid: str | None = None
    jpeg: bytes | None = None
    file: wikimedia.CommonsFile | None = None


# --- switches and what is to do -----------------------------------------------------------------


def enabled(conn: Connection) -> bool:
    """Both connections are on: MusicBrainz (who the artist is) and Wikimedia (the picture)."""
    return server_setting(conn, "musicbrainz_artists") == "on" and server_setting(conn, SETTING) == "on"


def auto_on(conn: Connection) -> bool:
    return server_setting(conn, AUTO_SETTING) == "on"


def run_requested(conn: Connection) -> bool:
    return bool(get_state(conn, RUN_KEY))


def active(conn: Connection) -> bool:
    """The job may run by itself: connections on, and an admin started a run or new artists are automatic."""
    return enabled(conn) and (auto_on(conn) or run_requested(conn))


def _due(now: int):
    s = artist_images.c
    return or_(
        s.artist_id.is_(None),
        s.status.is_(None),
        s.tag_id.is_distinct_from(artists.c.mb_artist_id),
        and_(s.status == NONE, s.fetched_at < now - NONE_RECHECK_MS),
        and_(s.status == ERROR, s.fetched_at < now - RETRY_MS),
    )


def _wanted():
    """Artists that may get a picture from the net: not removed, no upload, no artist.jpg."""
    s = artist_images.c
    return and_(
        artists.c.track_count > 0,
        artists.c.image_id.is_(None),
        or_(s.artist_id.is_(None), and_(s.locked.is_(False), s.upload_cover_id.is_(None))),
    )


def _joined():
    return artists.outerjoin(artist_images, artist_images.c.artist_id == artists.c.id).outerjoin(
        artist_musicbrainz, artist_musicbrainz.c.artist_id == artists.c.id
    )


def pending(conn: Connection, limit: int, now: int | None = None, only: int | None = None) -> list[Todo]:
    """The artists to look up next, most tracks first (`only`: just this one, if it is to do)."""
    now = now_ms() if now is None else now
    stmt = (
        select(
            artists.c.id,
            artists.c.name,
            artists.c.mb_artist_id,
            artist_musicbrainz.c.mbid,
            artist_musicbrainz.c.wikidata_id,
            artist_musicbrainz.c.status,
            artist_musicbrainz.c.version,
        )
        .select_from(_joined())
        .where(_wanted(), _due(now))
        .order_by(artists.c.track_count.desc(), artists.c.id)
        .limit(limit)
    )
    if only is not None:
        stmt = stmt.where(artists.c.id == only)
    return [
        Todo(
            r.id,
            r.name,
            r.mb_artist_id,
            r.wikidata_id,
            r.mbid,
            r.status == "ok" and r.version == mb.FIELDS_VERSION,
        )
        for r in conn.execute(stmt)
    ]


def count_pending(conn: Connection) -> int:
    return conn.execute(select(func.count()).select_from(_joined()).where(_wanted(), _due(now_ms()))).scalar_one()


def counts(conn: Connection) -> dict[str, int]:
    """For the settings page: pictures found, artists without a sure picture, failed, removed or by hand."""
    s = artist_images.c

    def n(*where) -> int:
        return conn.execute(select(func.count()).select_from(artist_images).where(*where)).scalar_one()

    return {
        "found": n(s.web_cover_id.is_not(None)),
        "none": n(s.status == NONE),
        "error": n(s.status == ERROR),
        "locked": n(s.locked.is_(True)),
        "uploaded": n(s.upload_cover_id.is_not(None)),
        "pending": count_pending(conn),
    }


# --- the net: who the artist is -----------------------------------------------------------------


def _phrase(name: str) -> str:
    """A Lucene phrase: the characters that would end or break it are dropped."""
    return '"' + "".join(c for c in name if c not in '"\\') + '"'


def search_exact_mbids(name: str) -> list[str]:
    """MusicBrainz ids of the artists that are called exactly `name` (case and accents aside) with the
    best score; several if there are namesakes."""
    data = get_json(MB_URL, {"query": f"artist:{_phrase(name)}", "fmt": "json", "limit": CANDIDATES})
    out = []
    for a in data.get("artists", []) if isinstance(data, dict) else []:
        if (
            isinstance(a, dict)
            and a.get("score") == 100
            and norm(a.get("name") or "") == norm(name)
            and mbid_of(a.get("id") or "") == a.get("id")
        ):
            out.append(a["id"])
    return out


def release_group_titles(mbid: str) -> set[str]:
    """The normalized titles of the artist's release groups (albums, singles, ...) at MusicBrainz."""
    data = get_json(MB_RELEASE_GROUPS, {"artist": mbid, "limit": RELEASE_GROUPS, "fmt": "json"})
    groups = data.get("release-groups", []) if isinstance(data, dict) else []
    return {norm(g["title"]) for g in groups if isinstance(g, dict) and isinstance(g.get("title"), str)}


def album_titles(conn: Connection, artist_id: int) -> set[str]:
    """What the library knows of the artist: the normalized titles of his albums."""
    rows = conn.execute(
        select(albums.c.title).where(albums.c.album_artist_id == artist_id, albums.c.track_count > 0)
    ).scalars()
    return {norm(t) for t in rows if t}


def confirmed(known: set[str], titles: set[str]) -> bool:
    """The library's album titles are at this MusicBrainz artist: two of them, or the one it has."""
    return bool(titles) and len(known & titles) >= min(NEEDED_TITLES, len(titles))


class _Pace:
    """Waits before every request but the first: about one per second, whatever answers."""

    def __init__(self, pause: Callable[[float], None]) -> None:
        self._pause, self._first = pause, True

    def __call__(self) -> None:
        if not self._first:
            self._pause(PAUSE_S)
        self._first = False


def identify(todo: Todo, titles: set[str], pace: _Pace) -> str | None:
    """The artist's MusicBrainz id, only if it is sure: from the tags, else the one namesake the library confirms."""
    if mbid := mbid_of(todo.tag):
        return mbid
    if not titles:
        return None  # nothing to confirm a name with
    pace()
    candidates = search_exact_mbids(todo.name)
    found = []
    for candidate in candidates:
        pace()
        if confirmed(release_group_titles(candidate), titles):
            found.append(candidate)
    return found[0] if len(found) == 1 else None


def look_up(todo: Todo, titles: set[str], pace: _Pace) -> Outcome:
    """Everything between the artist and a picture. Raises on a failed request (the caller says "error")."""
    mbid = identify(todo, titles, pace)
    if mbid is None:
        return Outcome(NONE, NO_MBID)
    if todo.mb_known and todo.mb_mbid == mbid:
        item = todo.mb_wikidata  # the MusicBrainz job has read it: no request
    else:
        pace()
        item = mb.fetch_artist(mbid).wikidata
    if not item:
        return Outcome(NONE, NO_WIKIDATA, mbid)
    pace()
    name = wikimedia.wikidata_image_name(item)
    if not name:
        return Outcome(NONE, NO_IMAGE, mbid)
    pace()
    file = wikimedia.commons_file(name)
    if file is None:
        return Outcome(NONE, UNUSABLE, mbid)
    pace()
    jpeg = wikimedia.square_jpeg(wikimedia.download(file.thumb_url))
    if jpeg is None:
        return Outcome(NONE, UNUSABLE, mbid)
    return Outcome(FOUND, None, mbid, jpeg, file)


# --- storing -------------------------------------------------------------------------------------


def _row(conn: Connection, artist_id: int):
    return conn.execute(select(artist_images).where(artist_images.c.artist_id == artist_id)).first()


def _save_row(conn: Connection, artist_id: int, **values) -> None:
    if _row(conn, artist_id) is None:
        conn.execute(insert(artist_images).values(artist_id=artist_id, **values))
    else:
        conn.execute(update(artist_images).where(artist_images.c.artist_id == artist_id).values(**values))


def _cover_id(conn: Connection, rendered: tuple[str, int, int], source: str) -> int:
    digest, width, height = rendered
    found = conn.execute(select(covers.c.id).where(covers.c.hash == digest)).scalar()
    if found is not None:
        return found
    return conn.execute(
        insert(covers).values(hash=digest, source=source, width=width, height=height, created_at=now_ms())
    ).inserted_primary_key[0]


def _refreshed(conn: Connection, artist_id: int) -> None:
    refresh_artists(conn, {artist_id})
    bump_library_generation(conn)


def _drop(conn: Connection, cover_ids: list[int | None]) -> list[str]:
    """Forget covers nothing uses any more; the hashes, for the caller to delete their files after the commit."""
    return [h for cid in dict.fromkeys(c for c in cover_ids if c is not None) if (h := drop_if_unused(conn, cid))]


def save(conn: Connection, todo: Todo, outcome: Outcome, rendered: CoverResult) -> list[str]:
    """Remember what the lookup found. A failed request keeps the last picture; "none" removes it only if the
    artist's MusicBrainz id changed (then it was another artist's). Returns hashes of covers to delete."""
    old = _row(conn, todo.id)
    values: dict = {"status": outcome.status, "reason": outcome.reason, "tag_id": todo.tag, "fetched_at": now_ms()}
    if outcome.mbid or outcome.status == NONE:
        values["mbid"] = outcome.mbid
    gone: list[int | None] = []
    if outcome.status == FOUND and rendered is not None and outcome.file is not None:
        f = outcome.file
        values |= {
            "web_cover_id": _cover_id(conn, rendered, "wikimedia"),
            "credit_author": f.author,
            "credit_license": f.license,
            "credit_license_url": f.license_url,
            "credit_url": f.page_url,
        }
        gone.append(old.web_cover_id if old else None)
    elif outcome.status == NONE and old is not None and old.web_cover_id is not None and old.tag_id != todo.tag:
        values |= {
            "web_cover_id": None,
            "credit_author": None,
            "credit_license": None,
            "credit_license_url": None,
            "credit_url": None,
        }
        gone.append(old.web_cover_id)
    _save_row(conn, todo.id, **values)
    _refreshed(conn, todo.id)
    return _drop(conn, gone)


def run_batch(
    db: Database,
    store: CoverStore,
    batch: int = BATCH,
    only: int | None = None,
    pause: Callable[[float], None] = time.sleep,
) -> dict:
    """Look up the next `batch` artists (or just `only`). The requests run outside of any transaction."""
    with db.read() as conn:
        todo = pending(conn, batch, only=only)
        titles = {t.id: album_titles(conn, t.id) for t in todo if not mbid_of(t.tag)}
    stats = {"artists": 0, "found": 0, "none": 0, "errors": 0}
    pace = _Pace(pause)
    for t in todo:
        rendered = None
        try:
            outcome = look_up(t, titles.get(t.id, set()), pace)
            if outcome.status == FOUND:
                rendered = store.ingest(outcome.jpeg)
                if rendered is None:
                    outcome = Outcome(NONE, UNUSABLE, outcome.mbid)
        except Exception as e:  # network, HTTP 429/5xx, bad JSON: try again tomorrow
            log.warning("artist_images.request_failed", artist=t.name, error=str(e))
            outcome = Outcome(ERROR)
        with db.write() as conn:
            dropped = save(conn, t, outcome, rendered)
        for digest in dropped:
            store.delete(digest)
        stats["artists"] += 1
        stats["found"] += outcome.status == FOUND
        stats["none"] += outcome.status == NONE
        stats["errors"] += outcome.status == ERROR
    with db.read() as conn:
        stats["left"] = count_pending(conn)
    return stats


# --- starting it ---------------------------------------------------------------------------------


def enqueue(conn: Connection, delay_ms: int = 0, follow_up: bool = False, only: int | None = None) -> int:
    # A job asks for its successor while it still runs: that one needs a key of its own (see artist_musicbrainz).
    key = f"artist-images:{only}" if only is not None else "artist-images"
    if follow_up:
        key = f"artist-images:next:{now_ms()}"  # not the running job's own key, or nothing would be queued
    payload = {"only": only} if only is not None else None
    return jobq.enqueue(conn, JOB_QUEUE, JOB_TYPE, payload, dedupe_key=key, delay_ms=delay_ms)


def start(conn: Connection, full: bool = False) -> None:
    """An admin starts the lookup: all artists still to do, failed ones again at once. `full` asks again
    for the artists with "none" too. Runs until nothing is left."""
    s = artist_images.c
    conn.execute(update(artist_images).where(s.status == ERROR).values(fetched_at=0))
    if full:
        conn.execute(update(artist_images).where(s.status == NONE).values(status=None))
    set_state(conn, RUN_KEY, str(now_ms()))
    if enabled(conn):
        enqueue(conn)


def stop(conn: Connection) -> None:
    """The request of an admin is done, or the connections went off."""
    delete_state(conn, RUN_KEY)


def running(conn: Connection) -> bool:
    return enabled(conn) and (
        (run_requested(conn) and count_pending(conn) > 0) or jobq.has_active(conn, JOB_QUEUE, JOB_TYPE)
    )


# --- by hand: what an admin sees and does on the artist page -------------------------------------


def _artist_exists(conn: Connection, artist_id: int) -> None:
    if conn.execute(select(artists.c.id).where(artists.c.id == artist_id)).first() is None:
        raise NotFound("artist not found")


def image_state(conn: Connection, artist_id: int) -> dict:
    """What the dialog of an admin shows: the picture of the artist and where it comes from, whether it
    was removed, and why the lookup found none."""
    r = conn.execute(
        select(
            artists.c.own_cover_id,
            artists.c.image_id,
            artist_images.c.status,
            artist_images.c.reason,
            artist_images.c.locked,
            artist_images.c.upload_cover_id,
            artist_images.c.web_cover_id,
            artist_images.c.credit_author,
            artist_images.c.credit_license,
            artist_images.c.credit_license_url,
            artist_images.c.credit_url,
            covers.c.hash,
        )
        .select_from(
            artists.outerjoin(artist_images, artist_images.c.artist_id == artists.c.id).outerjoin(
                covers, covers.c.id == artists.c.own_cover_id
            )
        )
        .where(artists.c.id == artist_id)
    ).first()
    if r is None:
        raise NotFound("artist not found")
    locked = bool(r.locked)
    source = (
        None
        if locked
        else "upload"
        if r.upload_cover_id
        else "folder"
        if r.image_id
        else "wikimedia"
        if r.web_cover_id
        else None
    )
    return {
        "cover": r.hash,
        "source": source,
        "locked": locked,
        "status": r.status,
        "reason": r.reason,
        "credit": credit_of(r) if source == "wikimedia" else None,
        "search_on": enabled(conn),
    }


def credit_of(r) -> dict | None:
    """The credit of a picture from Wikimedia (a row with the credit_* columns), as shown next to it."""
    if not r.credit_license:
        return None
    return {
        "author": r.credit_author,
        "license": r.credit_license,
        "license_url": r.credit_license_url,
        "page_url": r.credit_url,
    }


def picture_credit(r) -> dict | None:
    """The credit to show when the artist's picture is the one from Wikimedia (a row with image_id,
    upload_cover_id, web_cover_id, locked and the credit_* columns), else None."""
    if r.locked or r.upload_cover_id or r.image_id or not r.web_cover_id:
        return None
    return credit_of(r)


def credit_line(conn: Connection, artist_id: int, lang: str) -> str | None:
    """ "Foto: Jane Doe, CC BY-SA 4.0, Wikimedia Commons" when the artist's picture is one from Wikimedia, for
    clients that have no place for a credit of their own (the Subsonic biography)."""
    r = conn.execute(
        select(
            artists.c.image_id,
            artist_images.c.upload_cover_id,
            artist_images.c.web_cover_id,
            artist_images.c.locked,
            artist_images.c.credit_author,
            artist_images.c.credit_license,
            artist_images.c.credit_license_url,
            artist_images.c.credit_url,
        )
        .select_from(artists.join(artist_images, artist_images.c.artist_id == artists.c.id))
        .where(artists.c.id == artist_id)
    ).first()
    credit = picture_credit(r) if r is not None else None
    if credit is None:
        return None
    if credit["author"]:
        return tr(
            lang, "Foto: {author}, {license}, Wikimedia Commons", author=credit["author"], license=credit["license"]
        )
    return tr(lang, "Foto: {license}, Wikimedia Commons", license=credit["license"])


def set_upload(conn: Connection, artist_id: int, rendered: tuple[str, int, int]) -> list[str]:
    """The admin's own picture: it comes before every other, lifts a removal and is never touched by the
    lookup. Returns hashes of covers to delete."""
    _artist_exists(conn, artist_id)
    old = _row(conn, artist_id)
    cover_id = _cover_id(conn, rendered, "upload")
    _save_row(conn, artist_id, upload_cover_id=cover_id, locked=False)
    _refreshed(conn, artist_id)
    return _drop(conn, [old.upload_cover_id if old and old.upload_cover_id != cover_id else None])


def remove(conn: Connection, artist_id: int) -> list[str]:
    """Take the picture away (an uploaded one and the one from Wikimedia) and lock the artist for the lookup;
    an artist.jpg stays in the folder but is not shown. Returns hashes of covers to delete."""
    _artist_exists(conn, artist_id)
    old = _row(conn, artist_id)
    _save_row(
        conn,
        artist_id,
        locked=True,
        upload_cover_id=None,
        web_cover_id=None,
        credit_author=None,
        credit_license=None,
        credit_license_url=None,
        credit_url=None,
    )
    _refreshed(conn, artist_id)
    return _drop(conn, [old.upload_cover_id, old.web_cover_id] if old else [])


def search_again(conn: Connection, artist_id: int) -> None:
    """Lift the lock and look the artist up again, right away if the connections are on."""
    _artist_exists(conn, artist_id)
    _save_row(conn, artist_id, locked=False, status=None, reason=None, fetched_at=0)
    _refreshed(conn, artist_id)
    if enabled(conn):
        enqueue(conn, only=artist_id)
