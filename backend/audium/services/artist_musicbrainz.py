"""What MusicBrainz knows about each artist of the library: its genres and its country.

Only while the switch "musicbrainz_artists" is on (server setting, Einstellungen > Schnittstellen,
off by default). One request per artist, `artist/<mbid>?inc=genres+url-rels`, about one per second,
with audium's own User-Agent. Only the MusicBrainz id goes out (artists without one in the tags
are looked up by name first, exact matches only: the one case where a name is sent). Nothing about
the users leaves the server.

This is the one place that asks MusicBrainz about an artist. Another field of the same answer
(the Wikidata link for a picture, say) is added in three steps, without touching the rest, as the
country was (version 2):
1. a field on ArtistInfo and its reading in `parse_artist`,
2. its storing in `store` (a new column or table by a new migration),
3. FIELDS_VERSION + 1: artists asked before are asked again, one request each as always, and
   keep their old answers until the new ones are in.

Runs as small jobs on the scan worker (BATCH artists per job, most tracks first). Answers are
refreshed after REFRESH_MS, failed requests retried after RETRY_MS. Artists without genres at
MusicBrainz get an answer "ok" without any: audium guesses nothing.
"""

import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from sqlalchemy import Connection, and_, delete, func, insert, or_, select, update

from audium.analysis import genres as genre_norm
from audium.db.engine import Database
from audium.db.schema import artist_genres, artist_musicbrainz, artist_similar_status, artists, auto_playlists
from audium.jobs import queue as jobq
from audium.logging import get_logger
from audium.services import wikimedia
from audium.services.server_settings import server_setting
from audium.services.similar_artists import MB_URL, get_json, lookup_mbid, mbid_of
from audium.util import now_ms

log = get_logger(__name__)

SETTING = "musicbrainz_artists"
JOB_QUEUE = "scan"
JOB_TYPE = "artist_musicbrainz"
FIELDS_VERSION = 3  # 1: genres, 2: country, 3: Wikidata item (the picture, services/artist_images.py)
BATCH = 20
REFRESH_MS = 90 * 86_400_000
RETRY_MS = 86_400_000
PAUSE_S = 1.1  # MusicBrainz asks for at most one request per second
TOP_GENRES = 3
MAX_GENRES = 30


@dataclass
class ArtistInfo:
    """The answer of MusicBrainz for one artist, reduced to what audium keeps."""

    genres: list[tuple[str, int]] = field(default_factory=list)  # (name as written there, votes)
    country: str | None = None  # "DE": ISO 3166-1, None when MusicBrainz names none (or only a city)
    wikidata: str | None = None  # "Q42": the artist's Wikidata item, None when MusicBrainz links none


# MusicBrainz' "countries" that are no country: worldwide, Europe, unknown, Kosovo (XK stays, it is used)
_NOT_A_COUNTRY = {"XW", "XE", "XU"}
_CODE = re.compile(r"[A-Z]{2}")
MANUAL = "manual"
FROM_MUSICBRAINZ = "musicbrainz"


def valid_country(code: object) -> str | None:
    """The code as two capital letters, or None for anything else (and for "worldwide" and the like)."""
    if isinstance(code, str) and _CODE.fullmatch(code.strip().upper()):
        code = code.strip().upper()
        return None if code in _NOT_A_COUNTRY else code
    return None


def _country_of(data: dict) -> str | None:
    """The artist's `country`; else the country of its `area`: its own code, or, for a region
    (Bavaria: "DE-BY", England: "GB-ENG"), the country part of the region's code. A city has no code
    in this answer, and no further request is made to find its country: then there is none."""
    found = valid_country(data.get("country"))
    area = data.get("area")
    if found is None and isinstance(area, dict):
        for key in ("iso-3166-1-codes", "iso-3166-2-codes"):
            codes = area.get(key)
            if isinstance(codes, list):
                for code in codes:
                    found = valid_country(code.split("-")[0] if isinstance(code, str) else None)
                    if found:
                        return found
    return found


def _wikidata_of(data: dict) -> str | None:
    """The Wikidata item the url relations name (type "wikidata"), the first if there are several."""
    for rel in data.get("relations") or []:
        if isinstance(rel, dict) and rel.get("type") == "wikidata":
            resource = (rel.get("url") or {}).get("resource") if isinstance(rel.get("url"), dict) else None
            if item := wikimedia.wikidata_item(resource) if isinstance(resource, str) else None:
                return item
    return None


Fetch = Callable[[str], ArtistInfo]
Lookup = Callable[[str], str | None]


def parse_artist(data: object) -> ArtistInfo:
    """The wanted fields of an `artist/<mbid>?inc=genres+url-rels` answer; a field that is missing or
    odd stays empty, only an answer that is no artist at all is an error."""
    if not isinstance(data, dict) or not isinstance(data.get("id"), str):
        raise ValueError("not a MusicBrainz artist")
    info = ArtistInfo(country=_country_of(data), wikidata=_wikidata_of(data))
    for g in data.get("genres") or []:
        if isinstance(g, dict) and isinstance(g.get("name"), str) and g["name"].strip():
            votes = g.get("count")
            info.genres.append((g["name"].strip(), votes if isinstance(votes, int) and votes > 0 else 1))
    return info


def fetch_artist(mbid: str) -> ArtistInfo:
    # "genres url-rels" goes out as inc=genres+url-rels, the separator MusicBrainz knows
    return parse_artist(get_json(MB_URL + mbid, {"inc": "genres url-rels", "fmt": "json"}))


def display_name(name: str) -> str:
    """ "melodic death metal" -> "Melodic Death Metal" (MusicBrainz writes them in lower case)."""
    return genre_norm.display(name)


def link_slug(name: str) -> str:
    """The slug of the audium genre this one belongs to: "indie rock" is audium's "Indie". Whether
    audium has a genre page for it is found out when the artist is shown."""
    return genre_norm.slug(genre_norm.canonical(name) or name)


def _due(now: int):
    s = artist_musicbrainz.c
    return or_(
        s.artist_id.is_(None),
        s.version < FIELDS_VERSION,
        (s.status != "error") & (s.fetched_at < now - REFRESH_MS),
        (s.status == "error") & (s.fetched_at < now - RETRY_MS),
    )


def _with_status():
    return artists.outerjoin(artist_musicbrainz, artist_musicbrainz.c.artist_id == artists.c.id)


def pending(conn: Connection, limit: int, now: int | None = None) -> list[tuple[int, str, str | None]]:
    """[(artist id, name, MusicBrainz id we already have)] to ask next, most tracks first. The id
    comes from the tags, else from an earlier lookup by name (here or for similar artists)."""
    now = now_ms() if now is None else now
    rows = conn.execute(
        select(
            artists.c.id,
            artists.c.name,
            artists.c.mb_artist_id,
            artist_musicbrainz.c.mbid,
            artist_similar_status.c.mbid.label("similar_mbid"),
        )
        .select_from(_with_status().outerjoin(artist_similar_status, artist_similar_status.c.artist_id == artists.c.id))
        .where(artists.c.track_count > 0, _due(now))
        .order_by(artists.c.track_count.desc(), artists.c.id)
        .limit(limit)
    ).all()
    return [(r.id, r.name, mbid_of(r.mb_artist_id) or r.mbid or r.similar_mbid) for r in rows]


def count_pending(conn: Connection) -> int:
    return conn.execute(
        select(func.count()).select_from(_with_status()).where(artists.c.track_count > 0, _due(now_ms()))
    ).scalar_one()


def counts(conn: Connection) -> dict[str, int]:
    """For the settings page: artists asked for, and how many of them have genres or a country."""
    return {
        "asked": conn.execute(
            select(func.count()).select_from(artist_musicbrainz).where(artist_musicbrainz.c.status == "ok")
        ).scalar_one(),
        "with_genres": conn.execute(select(func.count(func.distinct(artist_genres.c.artist_id)))).scalar_one(),
        "with_country": conn.execute(
            select(func.count()).select_from(artists).where(artists.c.country.is_not(None))
        ).scalar_one(),
    }


def store(conn: Connection, artist_id: int, mbid: str | None, status: str, info: ArtistInfo | None) -> int:
    """Remember the answer. After an error the last good one stays (only the time of trying changes).
    A country set by hand is never touched, nor one from ListenBrainz that MusicBrainz has no answer
    to. Returns the number of genres stored."""
    conn.execute(delete(artist_musicbrainz).where(artist_musicbrainz.c.artist_id == artist_id))
    conn.execute(
        insert(artist_musicbrainz).values(
            artist_id=artist_id,
            mbid=mbid,
            status=status,
            version=FIELDS_VERSION,
            fetched_at=now_ms(),
            wikidata_id=info.wikidata if info is not None and status != "error" else None,
        )
    )
    if status == "error" or info is None:
        return 0
    if info.country:
        conn.execute(
            update(artists)
            .where(artists.c.id == artist_id, artists.c.country_source.is_distinct_from(MANUAL))
            .values(country=info.country, country_source=FROM_MUSICBRAINZ)
        )
    else:  # a country that came from ListenBrainz (services/artist_country_lb.py) stays
        conn.execute(
            update(artists)
            .where(artists.c.id == artist_id, artists.c.country_source == FROM_MUSICBRAINZ)
            .values(country=None, country_source=None)
        )
    conn.execute(delete(artist_genres).where(artist_genres.c.artist_id == artist_id))
    chosen: dict[str, tuple[str, int]] = {}
    for name, votes in sorted(info.genres, key=lambda g: -g[1])[:MAX_GENRES]:
        shown = display_name(name)
        chosen.setdefault(shown, (link_slug(name), votes))
    if chosen:
        conn.execute(
            insert(artist_genres),
            [
                {"artist_id": artist_id, "name": n, "slug": slug, "votes": votes, "source": "musicbrainz"}
                for n, (slug, votes) in chosen.items()
            ],
        )
    return len(chosen)


def run_batch(
    db: Database,
    batch: int = BATCH,
    fetch: Fetch | None = None,
    lookup: Lookup | None = None,
    pause: Callable[[float], None] = time.sleep,
) -> dict:
    """Ask for the next `batch` artists. The requests run outside of any transaction."""
    fetch, lookup = fetch or fetch_artist, lookup or lookup_mbid  # looked up now, so tests can replace them
    with db.read() as conn:
        todo = pending(conn, batch)
    stats = {"artists": 0, "genres": 0, "no_mbid": 0, "errors": 0}
    for i, (artist_id, name, mbid) in enumerate(todo):
        if i:
            pause(PAUSE_S)
        status, info = "ok", None
        try:
            if mbid is None:
                mbid = lookup(name)
                pause(PAUSE_S)
            if mbid is None:
                status = "no_mbid"
                info = ArtistInfo()  # no sure match: no genres, and nothing guessed
            else:
                info = fetch(mbid)
        except Exception as e:  # network, HTTP 429/5xx, bad JSON: try again another day
            log.warning("artist_musicbrainz.request_failed", artist=name, error=str(e))
            status = "error"
        with db.write() as conn:
            stats["genres"] += store(conn, artist_id, mbid, status, info)
        stats["artists"] += 1
        stats["no_mbid"] += status == "no_mbid"
        stats["errors"] += status == "error"
    with db.read() as conn:
        stats["left"] = count_pending(conn)
    return stats


def enabled(conn: Connection) -> bool:
    return server_setting(conn, SETTING) == "on"


def enqueue(conn: Connection, delay_ms: int = 0, follow_up: bool = False) -> int:
    # A job asks for its successor while it still runs: that one needs a key of its own, else it is
    # taken for the running job and the next batch waits for the scheduler's next round (a minute).
    key = "artist-musicbrainz:next" if follow_up else "artist-musicbrainz"
    return jobq.enqueue(conn, JOB_QUEUE, JOB_TYPE, dedupe_key=key, delay_ms=delay_ms)


def refresh_all(conn: Connection) -> None:
    """Ask for every artist again; the last good answers stay until the new ones are in."""
    conn.execute(update(artist_musicbrainz).values(fetched_at=0))
    enqueue(conn)


# --- reading: what the artist page shows --------------------------------------------------------


def genres_column():
    """The artist's genres as one JSON text, to select with the artist itself (no statement of
    its own: the artist page's SQL budget is tight). Read it with `top_genres`."""
    g = artist_genres.c
    linked = and_(
        auto_playlists.c.key == "genre:" + g.slug,
        auto_playlists.c.status == "published",
        auto_playlists.c.access == "all",  # a restricted genre page is not for everyone: no link
    )
    return (
        select(
            func.json_group_array(
                func.json_object("name", g.name, "votes", g.votes, "auto_id", auto_playlists.c.id),
            )
        )
        .select_from(artist_genres.outerjoin(auto_playlists, linked))
        .where(g.artist_id == artists.c.id)
        .correlate(artists)
        .scalar_subquery()
    )


def top_genres(raw: str | None, limit: int = TOP_GENRES) -> list[dict]:
    """[{name, votes, auto_id}] of `genres_column`, the most voted first. `auto_id` is the
    auto-playlist (the genre page) when audium has one, else None."""
    items = json.loads(raw) if raw else []
    items.sort(key=lambda g: (-g["votes"], g["name"]))
    return items[:limit]


# --- the country: set by hand, and what the info dialog of an artist shows -----------------------


def set_country(conn: Connection, artist_id: int, code: str | None) -> bool:
    """An admin sets the country (it stays, the job never overwrites it) or, with None, takes the
    manual one back: the artist is asked at MusicBrainz again (when the switch is on) and keeps
    nothing until the answer is in. False when there is no such artist or the code is no country."""
    if code is not None and valid_country(code) is None:
        return False
    row = conn.execute(select(artists.c.id).where(artists.c.id == artist_id)).first()
    if row is None:
        return False
    if code is None:
        conn.execute(
            update(artists)
            .where(artists.c.id == artist_id)
            .values(country=None, country_source=None, country_asked_at=None)  # ListenBrainz may be asked again too
        )
        conn.execute(update(artist_musicbrainz).where(artist_musicbrainz.c.artist_id == artist_id).values(version=0))
        if enabled(conn):
            enqueue(conn)
    else:
        conn.execute(
            update(artists).where(artists.c.id == artist_id).values(country=valid_country(code), country_source=MANUAL)
        )
    return True


def lookup_state(conn: Connection, artist_id: int) -> tuple[str, bool]:
    """("off" | "waiting" | "ok" | "no_mbid" | "error", the artist has a MusicBrainz id): why an
    artist has no country, for the hint of the info dialog."""
    r = conn.execute(
        select(
            artists.c.mb_artist_id, artist_musicbrainz.c.status, artist_musicbrainz.c.mbid, artist_musicbrainz.c.version
        )
        .select_from(_with_status())
        .where(artists.c.id == artist_id)
    ).first()
    has_mbid = r is not None and bool(mbid_of(r.mb_artist_id) or r.mbid)
    if not enabled(conn):
        return "off", has_mbid
    if r is None or r.status is None or r.version < FIELDS_VERSION:
        return "waiting", has_mbid
    return r.status, has_mbid
