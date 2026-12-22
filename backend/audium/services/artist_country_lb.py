"""The country of an artist from ListenBrainz, for artists MusicBrainz names none for.

ListenBrainz's labs endpoint `artist-country-code-from-artist-mbid` answers with the ISO country
code (`country_code`, "SE") of an artist's MusicBrainz area. It is the same data as MusicBrainz'
`area`, but with the step MusicBrainz' artist answer lacks: an artist whose area is a city or a
region has its country there (the answer of services/artist_musicbrainz.py has none then). It takes
many ids in one request.

Only while the switch "listenbrainz_country" is on (Einstellungen > Schnittstellen, off by default),
a connection of its own, separate from the one to MusicBrainz and the radio's similar artists. Only
MusicBrainz ids go out (from the tags, or found by the MusicBrainz job; never a name), nothing about
the users. The order of the sources stays: a country set by hand wins, then MusicBrainz, then this
one. It only fills where there is no country, and MusicBrainz' own answer replaces it later.

Runs as small jobs on the scan worker (BATCH artists per request, most tracks first). An answer
("none" included) is remembered in artists.country_asked_at and asked again after REFRESH_MS, a
failed request after RETRY_MS.
"""

import json
import urllib.request
from collections.abc import Callable

from sqlalchemy import Connection, func, or_, select, update

from audium.db.engine import Database
from audium.db.schema import artist_musicbrainz, artist_similar_status, artists
from audium.jobs import queue as jobq
from audium.logging import get_logger
from audium.services.artist_musicbrainz import MANUAL, valid_country
from audium.services.server_settings import server_setting
from audium.services.similar_artists import USER_AGENT, mbid_of
from audium.util import now_ms

log = get_logger(__name__)

SETTING = "listenbrainz_country"
FROM_LISTENBRAINZ = "listenbrainz"
JOB_QUEUE = "scan"
JOB_TYPE = "artist_country_lb"
URL = "https://labs.api.listenbrainz.org/artist-country-code-from-artist-mbid/json"
BATCH = 50
REFRESH_MS = 90 * 86_400_000
RETRY_MS = 86_400_000
_TIMEOUT_S = 30

Fetch = Callable[[list[str]], dict[str, str]]


def fetch_countries(mbids: list[str]) -> dict[str, str]:
    """{MusicBrainz id: country code} of the artists ListenBrainz knows a country for."""
    req = urllib.request.Request(
        URL,
        data=json.dumps([{"artist_mbid": m} for m in mbids]).encode(),
        headers={"User-Agent": USER_AGENT, "Accept": "application/json", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as resp:  # noqa: S310 - fixed https URL
        return parse(json.loads(resp.read()))


def parse(data: object) -> dict[str, str]:
    """The ids with a country of the answer; entries that are odd or name no country are left out."""
    if not isinstance(data, list):
        raise ValueError("not a list of artists")
    out: dict[str, str] = {}
    for d in data:
        if (
            isinstance(d, dict)
            and isinstance(d.get("artist_mbid"), str)
            and (code := valid_country(d.get("country_code")))
        ):
            out[d["artist_mbid"].lower()] = code
    return out


def enabled(conn: Connection) -> bool:
    return server_setting(conn, SETTING) == "on"


def _due(now: int):
    asked = artists.c.country_asked_at
    return or_(asked.is_(None), asked < now - REFRESH_MS)


def _candidates(now: int):
    """Artists that have no country and no one set one by hand, and are due."""
    return (
        artists.c.track_count > 0,
        artists.c.country.is_(None),
        artists.c.country_source.is_distinct_from(MANUAL),
        _due(now),
    )


def _with_mbid():
    return artists.outerjoin(artist_musicbrainz, artist_musicbrainz.c.artist_id == artists.c.id).outerjoin(
        artist_similar_status, artist_similar_status.c.artist_id == artists.c.id
    )


def _has_mbid():
    return or_(
        artists.c.mb_artist_id.is_not(None),
        artist_musicbrainz.c.mbid.is_not(None),
        artist_similar_status.c.mbid.is_not(None),
    )


def pending(conn: Connection, limit: int, now: int | None = None) -> list[tuple[int, str]]:
    """[(artist id, MusicBrainz id)] to ask next, most tracks first. Artists without an id are
    not asked: a name is never sent here."""
    now = now_ms() if now is None else now
    rows = conn.execute(
        select(
            artists.c.id,
            artists.c.mb_artist_id,
            artist_musicbrainz.c.mbid,
            artist_similar_status.c.mbid.label("similar_mbid"),
        )
        .select_from(_with_mbid())
        .where(*_candidates(now), _has_mbid())
        .order_by(artists.c.track_count.desc(), artists.c.id)
        .limit(limit)
    ).all()
    found = [(r.id, mbid_of(r.mb_artist_id) or mbid_of(r.mbid) or mbid_of(r.similar_mbid)) for r in rows]
    return [(i, m) for i, m in found if m]


def count_pending(conn: Connection) -> int:
    return conn.execute(
        select(func.count()).select_from(_with_mbid()).where(*_candidates(now_ms()), _has_mbid())
    ).scalar_one()


def counts(conn: Connection) -> int:
    """For the settings page: artists whose country comes from here."""
    return conn.execute(
        select(func.count()).select_from(artists).where(artists.c.country_source == FROM_LISTENBRAINZ)
    ).scalar_one()


def store(conn: Connection, asked: list[tuple[int, str]], found: dict[str, str], failed: bool) -> int:
    """Remember the answers: the time of asking for all, a country only where there is none (and
    none by hand or from MusicBrainz, which may have come meanwhile). Returns the countries stored."""
    # A failed request is asked again after RETRY_MS, not at once.
    stamp = now_ms() - REFRESH_MS + RETRY_MS if failed else now_ms()
    conn.execute(update(artists).where(artists.c.id.in_([i for i, _ in asked])).values(country_asked_at=stamp))
    stored = 0
    for artist_id, mbid in asked:
        if code := None if failed else found.get(mbid):
            stored += conn.execute(
                update(artists)
                .where(artists.c.id == artist_id, artists.c.country.is_(None), artists.c.country_source.is_(None))
                .values(country=code, country_source=FROM_LISTENBRAINZ)
            ).rowcount
    return stored


def run_batch(db: Database, fetch: Fetch | None = None, batch: int = BATCH) -> dict:
    """Ask for the next `batch` artists in one request."""
    fetch = fetch or fetch_countries  # looked up now, so tests can replace it
    with db.read() as conn:
        todo = pending(conn, batch)
    stats = {"artists": len(todo), "countries": 0, "errors": 0}
    if todo:
        found: dict[str, str] = {}
        failed = False
        try:
            found = fetch(sorted({m for _, m in todo}))
        except Exception as e:  # network, HTTP 429/5xx, bad JSON: try again another day
            log.warning("artist_country_lb.request_failed", error=str(e))
            failed = True
        with db.write() as conn:
            stats["countries"] = store(conn, todo, found, failed)
        stats["errors"] = int(failed)
    with db.read() as conn:
        stats["left"] = count_pending(conn)
    return stats


def enqueue(conn: Connection, delay_ms: int = 0, follow_up: bool = False) -> int:
    key = "artist-country-lb:next" if follow_up else "artist-country-lb"
    return jobq.enqueue(conn, JOB_QUEUE, JOB_TYPE, dedupe_key=key, delay_ms=delay_ms)
