"""How popular a track is worldwide: plays and listeners at ListenBrainz, stored per track.

One value per track that other functions (top songs of an artist, quiz, radio, mixes) read from
the table track_popularity instead of asking ListenBrainz themselves. Endpoints (ListenBrainz
popularity API, https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html):
- POST /1/popularity/recording {"recording_mbids": [...]}: many ids in one request, the answer
  keeps the order, an unknown recording has null counts. Used for tracks with a recording id in the tags.
- GET /1/popularity/top-recordings-for-artist/<artist mbid>: the artist's recordings, most played
  first. Used for tracks without a recording id: matched by title (fuzzy like the charts), only
  with an artist MusicBrainz id; what does not match surely stays without a value. Nothing is guessed.

Only while the switch of the source "artists" ("Ähnliche Künstler", Einstellungen > Radio & Mixe) is
on. Only MusicBrainz ids go out, never a name, nothing about the users. Runs as small jobs on the
scan worker in the background (never at a page view), about one request per second. An answer is
asked again after REFRESH_MS. A failed request (network, HTTP 429/5xx) ends the run: the tracks stay
untouched and the next step waits (the server's Retry-After, else 10 minutes).
"""

import json
import math
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import Connection, func, or_, select, update

from audium.analysis import sources
from audium.analysis.charts import norm_title
from audium.db.engine import Database
from audium.db.schema import (
    artist_musicbrainz,
    artist_similar_status,
    artists,
    track_artists,
    track_popularity,
    tracks,
)
from audium.jobs import queue as jobq
from audium.logging import get_logger
from audium.services import catalog
from audium.services.similar_artists import USER_AGENT, mbid_of
from audium.util import norm, now_ms

log = get_logger(__name__)

BASE_URL = "https://api.listenbrainz.org/1/popularity"
JOB_QUEUE = "scan"
JOB_TYPE = "track_popularity"
BATCH = 50  # recording ids per request (the server's limit is higher)
ARTISTS_PER_JOB = 10
REFRESH_MS = 30 * 86_400_000
PAUSE_AFTER_ERROR_S = 600  # after a failed request the next step waits this long (or the server's Retry-After)
MIN_PAUSE_S = 60
MAX_PAUSE_S = 3600
_PAUSE_S = 1.1  # ListenBrainz asks for at most one request per second
_TIMEOUT_S = 30
# The play count that counts as 100 on the global scale (a huge hit); the scale is logarithmic.
TOP_LISTENS = 5_000_000
MIN_TOP_TRACKS = 3  # a shorter list of popular tracks is not worth a section

_NOT_ALNUM = re.compile(r"[\W_]+")
# Words that name another recording of a song. A remaster is not one; feat. is no other recording either.
_VARIANT = re.compile(r"\b(live|remix|mix|acoustic|unplugged|cover|demo|instrumental|karaoke|edit|reprise|session)\b")

FetchRecordings = Callable[[list[str]], dict[str, tuple[int, int]]]
FetchTop = Callable[[str], list[tuple[str, int, int]]]


def _request(req: urllib.request.Request) -> object:
    with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as resp:  # noqa: S310 - fixed https URL
        return json.loads(resp.read())


def _count(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def fetch_recordings(mbids: list[str]) -> dict[str, tuple[int, int]]:
    """{recording id: (listens, listeners)} of the recordings ListenBrainz has counts for."""
    req = urllib.request.Request(
        f"{BASE_URL}/recording",
        data=json.dumps({"recording_mbids": mbids}).encode(),
        headers={"User-Agent": USER_AGENT, "Accept": "application/json", "Content-Type": "application/json"},
    )
    return parse_recordings(_request(req))


def parse_recordings(data: object) -> dict[str, tuple[int, int]]:
    if not isinstance(data, list):
        raise ValueError("not a list of recordings")
    out: dict[str, tuple[int, int]] = {}
    for d in data:
        if not (isinstance(d, dict) and isinstance(d.get("recording_mbid"), str)):
            continue
        listens, users = _count(d.get("total_listen_count")), _count(d.get("total_user_count"))
        if listens is not None and users is not None:  # null counts: not known
            out[d["recording_mbid"].lower()] = (listens, users)
    return out


def fetch_top(artist_mbid: str) -> list[tuple[str, int, int]]:
    """[(title, listens, listeners)] of the artist's most played recordings."""
    req = urllib.request.Request(
        f"{BASE_URL}/top-recordings-for-artist/{urllib.parse.quote(artist_mbid)}",
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    return parse_top(_request(req))


def parse_top(data: object) -> list[tuple[str, int, int]]:
    if not isinstance(data, list):
        raise ValueError("not a list of recordings")
    out = []
    for d in data:
        if isinstance(d, dict) and isinstance(d.get("recording_name"), str):
            listens, users = _count(d.get("total_listen_count")), _count(d.get("total_user_count"))
            if listens is not None and users is not None:
                out.append((d["recording_name"], listens, users))
    return out


def enabled(conn: Connection) -> bool:
    """The same switch as the similar artists."""
    return sources.load(conn)["artists"].on


def _due(now: int):
    p = track_popularity.c
    return or_(
        p.track_id.is_(None),
        p.fetched_at < now - REFRESH_MS,
    )


def _todo(now: int):
    return (tracks.c.missing_since.is_(None), _due(now))


def _joined():
    return tracks.outerjoin(track_popularity, track_popularity.c.track_id == tracks.c.id)


def _without_recording():
    return or_(tracks.c.mb_recording_id.is_(None), tracks.c.mb_recording_id == "")


def count_pending(conn: Connection) -> int:
    return conn.execute(select(func.count()).select_from(_joined()).where(*_todo(now_ms()))).scalar_one()


def pending(conn: Connection, limit: int) -> list[int]:
    return list(
        conn.execute(
            select(tracks.c.id).select_from(_joined()).where(*_todo(now_ms())).order_by(tracks.c.id).limit(limit)
        ).scalars()
    )


def known_percent(conn: Connection) -> int:
    """Share of the tracks (whole percent) that have a popularity value."""
    total = conn.execute(select(func.count()).select_from(tracks).where(tracks.c.missing_since.is_(None))).scalar_one()
    if not total:
        return 0
    known = conn.execute(
        select(func.count())
        .select_from(tracks.join(track_popularity, track_popularity.c.track_id == tracks.c.id))
        .where(tracks.c.missing_since.is_(None), track_popularity.c.listen_count.is_not(None))
    ).scalar_one()
    return round(100 * known / total)


def store(conn: Connection, answers: dict[int, tuple[int, int] | None], source: str) -> int:
    """Remember an answer per track: counts, or None for "no sure match". Returns the tracks with counts."""
    now = now_ms()
    stored = 0
    for track_id, counts in answers.items():
        values = {
            "status": "ok" if counts else "none",
            "listen_count": counts[0] if counts else None,
            "user_count": counts[1] if counts else None,
            "source": source if counts else None,
            "fetched_at": now,
        }
        stored += counts is not None
        updated = conn.execute(
            update(track_popularity).where(track_popularity.c.track_id == track_id).values(**values)
        ).rowcount
        if not updated:
            conn.execute(track_popularity.insert().values(track_id=track_id, **values))
    return stored


def _rejected(e: Exception) -> bool:
    """ListenBrainz refused this very question (an id it cannot read), so asking again never helps."""
    return isinstance(e, urllib.error.HTTPError) and e.code in (400, 404)


def _retry_after_s(e: Exception) -> int:
    """How long to wait after a failed request: the server's Retry-After (429/503), else PAUSE_AFTER_ERROR_S."""
    header = e.headers.get("Retry-After") if isinstance(e, urllib.error.HTTPError) else None
    try:
        seconds = int(header) if header else PAUSE_AFTER_ERROR_S
    except ValueError:
        seconds = PAUSE_AFTER_ERROR_S
    return min(MAX_PAUSE_S, max(MIN_PAUSE_S, seconds))


def _by_recording(db: Database, fetch: FetchRecordings, stats: dict) -> bool:
    """One request for up to BATCH tracks that have a recording id; False if there were none.
    If the request fails, nothing is stored (the tracks stay due) and the run ends with a pause."""
    with db.read() as conn:
        rows = conn.execute(
            select(tracks.c.id, tracks.c.mb_recording_id)
            .select_from(_joined())
            .where(*_todo(now_ms()), ~_without_recording())
            .order_by(tracks.c.id)
            .limit(BATCH)
        ).all()
    if not rows:
        return False
    ids = {r.id: mbid_of(r.mb_recording_id) for r in rows}
    ask = sorted({m for m in ids.values() if m})
    found: dict[str, tuple[int, int]] = {}
    if ask:
        try:
            found = fetch(ask)
        except Exception as e:  # network, HTTP 429/5xx, bad JSON: stop, try again after a pause
            log.warning("track_popularity.request_failed", error=str(e))
            if not _rejected(e):
                stats["errors"] += 1
                stats["retry_after_s"] = _retry_after_s(e)
                return True
    with db.write() as conn:
        stats["matched"] += store(conn, {i: found.get(m) if m else None for i, m in ids.items()}, "recording")
    stats["tracks"] += len(ids)
    return True


def _artist_mbids(conn: Connection, artist_ids: list[int]) -> dict[int, str]:
    rows = conn.execute(
        select(
            artists.c.id,
            artists.c.mb_artist_id,
            artist_musicbrainz.c.mbid.label("mb"),
            artist_similar_status.c.mbid.label("similar"),
        )
        .select_from(
            artists.outerjoin(artist_musicbrainz, artist_musicbrainz.c.artist_id == artists.c.id).outerjoin(
                artist_similar_status, artist_similar_status.c.artist_id == artists.c.id
            )
        )
        .where(artists.c.id.in_(artist_ids))
    ).all()
    found = {r.id: mbid_of(r.mb_artist_id) or mbid_of(r.mb) or mbid_of(r.similar) for r in rows}
    return {i: m for i, m in found.items() if m}


def _variants(title: str) -> frozenset[str]:
    """The words that make a different recording of the same song (live, remix, ...). A remaster is
    the same recording and not one of them."""
    return frozenset(m.group(0) for m in _VARIANT.finditer(norm(title)))


def _exact(title: str) -> str:
    return _NOT_ALNUM.sub("", norm(title))


def _match(title: str, top: list[tuple[str, int, int]]) -> tuple[int, int] | None:
    """The counts of `title` among the artist's top recordings. The exact title (only case, accents
    and punctuation ignored) comes first. Else a title that differs by a remaster, feat. or similar
    only; but never when one has a live/remix/acoustic/cover/... addition and the other has not."""
    exact = max((c for c in top if _exact(c[0]) == _exact(title)), default=None, key=lambda c: c[1])
    if exact:
        return exact[1], exact[2]
    loose = norm_title(title)
    variants = _variants(title)
    same = [c for c in top if norm_title(c[0]) == loose and _variants(c[0]) == variants]
    best = max(same, default=None, key=lambda c: c[1])
    return (best[1], best[2]) if best else None


def _by_artist(db: Database, fetch: FetchTop, pause: Callable[[float], None], stats: dict) -> bool:
    """The tracks without a recording id of the next artists, matched by title among the artist's
    top recordings. Artists without a MusicBrainz id are not asked (their tracks get no value).
    If a request fails, the run ends there: the artists after it are not touched."""
    with db.read() as conn:
        artist_ids = list(
            conn.execute(
                select(tracks.c.artist_id)
                .select_from(_joined().join(artists, artists.c.id == tracks.c.artist_id))
                .where(*_todo(now_ms()), _without_recording())
                .group_by(tracks.c.artist_id)
                .order_by(func.max(artists.c.track_count).desc(), tracks.c.artist_id)
                .limit(ARTISTS_PER_JOB)
            ).scalars()
        )
        if not artist_ids:
            return False
        mbids = _artist_mbids(conn, artist_ids)
        rows = conn.execute(
            select(tracks.c.id, tracks.c.title, tracks.c.artist_id)
            .select_from(_joined())
            .where(*_todo(now_ms()), _without_recording(), tracks.c.artist_id.in_(artist_ids))
        ).all()
    by_artist: dict[int, list] = {}
    for r in rows:
        by_artist.setdefault(r.artist_id, []).append(r)
    asked = 0
    for artist_id in artist_ids:
        mine = by_artist.get(artist_id, [])
        answers: dict[int, tuple[int, int] | None] = {r.id: None for r in mine}
        if artist_id in mbids:
            if asked:
                pause(_PAUSE_S)
            asked += 1
            try:
                top = fetch(mbids[artist_id])
                answers = {r.id: _match(r.title, top) for r in mine}
            except Exception as e:
                log.warning("track_popularity.request_failed", artist_id=artist_id, error=str(e))
                if not _rejected(e):
                    stats["errors"] += 1
                    stats["retry_after_s"] = _retry_after_s(e)
                    return True
        with db.write() as conn:
            stats["matched"] += store(conn, answers, "artist")
        stats["tracks"] += len(mine)
    return True


def run_batch(
    db: Database,
    fetch_rec: FetchRecordings | None = None,
    fetch_artist: FetchTop | None = None,
    pause: Callable[[float], None] = time.sleep,
) -> dict:
    """One step: a request for tracks with recording ids, else the next artists' top recordings.
    The requests run outside of any transaction."""
    fetch_rec = fetch_rec or fetch_recordings  # looked up now, so tests can replace them
    fetch_artist = fetch_artist or fetch_top
    stats = {"tracks": 0, "matched": 0, "errors": 0, "retry_after_s": 0}
    if not _by_recording(db, fetch_rec, stats):
        _by_artist(db, fetch_artist, pause, stats)
    with db.read() as conn:
        stats["left"] = count_pending(conn)
    return stats


def enqueue(conn: Connection, delay_ms: int = 0, follow_up: bool = False) -> int:
    key = "track-popularity:next" if follow_up else "track-popularity"
    return jobq.enqueue(conn, JOB_QUEUE, JOB_TYPE, dedupe_key=key, delay_ms=delay_ms)


@dataclass(frozen=True)
class Popularity:
    listens: int
    listeners: int
    score: int  # 0-100 worldwide
    relative: int  # 0-100 among the artist's tracks that have a value


def _scale(listens: int, top: int) -> int:
    if listens <= 0 or top <= 0:
        return 0
    return min(100, round(100 * math.log1p(listens) / math.log1p(top)))


def score(listens: int) -> int:
    """0-100 from a play count, on a logarithmic scale (TOP_LISTENS plays or more = 100)."""
    return _scale(listens, TOP_LISTENS)


def for_tracks(conn: Connection, track_ids: list[int]) -> dict[int, Popularity]:
    """The popularity of the tracks that have one; the others are left out. For the functions that
    build on it (top songs, quiz, radio): they read here and never ask ListenBrainz."""
    if not track_ids:
        return {}
    p = track_popularity.c
    rows = conn.execute(
        select(tracks.c.id, tracks.c.artist_id, p.listen_count, p.user_count)
        .select_from(tracks.join(track_popularity, p.track_id == tracks.c.id))
        .where(tracks.c.id.in_(track_ids), p.listen_count.is_not(None))
    ).all()
    tops = dict(
        conn.execute(
            select(tracks.c.artist_id, func.max(p.listen_count))
            .select_from(tracks.join(track_popularity, p.track_id == tracks.c.id))
            .where(tracks.c.artist_id.in_({r.artist_id for r in rows}), p.listen_count.is_not(None))
            .group_by(tracks.c.artist_id)
        )
        .tuples()
        .all()
    )
    return {
        r.id: Popularity(
            r.listen_count, r.user_count or 0, score(r.listen_count), _scale(r.listen_count, tops[r.artist_id])
        )
        for r in rows
    }


def _distinct_songs(rows, limit: int, seen: set[str]) -> list[int]:
    """The ids of the rows, one per song; `seen` holds the titles already taken."""
    out: list[int] = []
    for r in rows:
        key = norm_title(r.title)
        if key in seen:
            continue
        seen.add(key)
        out.append(r.id)
        if len(out) >= limit:
            break
    return out


def top_track_ids(conn: Connection, artist_id: int, limit: int) -> list[int]:
    """The artist's popular tracks in the library: first the ones most played at ListenBrainz
    (only with the permission for it), then, up to the limit, the ones played most on this server
    (at least one play). The same song on several releases comes once, as its best copy. A list
    shorter than MIN_TOP_TRACKS is empty, so the page shows no section."""
    p = track_popularity.c
    seen: set[str] = set()
    out: list[int] = []
    if enabled(conn):
        rows = conn.execute(
            select(tracks.c.id, tracks.c.title)
            .select_from(
                tracks.join(track_popularity, p.track_id == tracks.c.id).join(
                    track_artists, track_artists.c.track_id == tracks.c.id
                )
            )
            .where(
                track_artists.c.artist_id == artist_id,
                tracks.c.missing_since.is_(None),
                p.listen_count > 0,
            )
            .order_by(p.listen_count.desc(), tracks.c.id)
            .limit(limit * 4)
        ).all()
        out = _distinct_songs(rows, limit, seen)
    if len(out) < limit:
        own = catalog.played_track_rows(conn, artist_id, limit * 4)
        out += _distinct_songs(own, limit - len(out), seen)
    return out if len(out) >= MIN_TOP_TRACKS else []
