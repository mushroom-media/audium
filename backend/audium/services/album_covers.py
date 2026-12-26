"""Album covers an admin sets by hand: an uploaded image or one found online (Cover Art Archive).

`albums.custom_cover_id` comes before what the scanner finds (folder image, embedded cover; see
`_ALBUM_AGG` in scanner/scan.py), so a rescan never replaces it. Removing it brings the scanner's
cover back. The music files are never touched: the image lives in the cover store only.

Searching online happens only when the admin asks for it. Only the album title, the album artist
and the MusicBrainz release id leave the server: a release search at musicbrainz.org (without an
id), then the front cover at coverartarchive.org.
"""

import base64
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import Connection, insert, select, text, update

from audium import __version__
from audium.db.schema import albums, artists, covers
from audium.db.state import bump_library_generation
from audium.errors import BadRequest, NotFound
from audium.scanner.covers import CoverStore
from audium.scanner.scan import refresh_albums, refresh_artists
from audium.util import now_ms

MB_RELEASE_URL = "https://musicbrainz.org/ws/2/release/"
CAA_FRONT_URL = "https://coverartarchive.org/release/{mbid}/front-500"
USER_AGENT = f"audium/{__version__} (self-hosted music server)"
MAX_CANDIDATES = 5
MAX_IMAGE_BYTES = 10_000_000
_TIMEOUT_S = 20
_MB_PAUSE_S = 1.1  # MusicBrainz asks for at most one request per second

_mb_lock = threading.Lock()
_mb_last = 0.0


@dataclass
class Found:
    mbid: str
    title: str
    artist: str
    year: int | None
    image: bytes


# (url) -> body bytes; None for "not there" (404). Replaced in tests, no real network.
Fetch = Callable[[str], bytes | None]


def http_get(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as resp:  # noqa: S310 - fixed https URLs
            return resp.read(MAX_IMAGE_BYTES + 1)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def mb_get_url(fetch: Fetch, url: str) -> object:
    """A MusicBrainz request, paced to one per second whoever asks (manual search and the scan)."""
    global _mb_last
    with _mb_lock:
        wait = _mb_last + _MB_PAUSE_S - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            body = fetch(url)
        finally:
            _mb_last = time.monotonic()
    return json.loads(body) if body else {}


def _mb_get(fetch: Fetch, params: dict) -> object:
    return mb_get_url(fetch, f"{MB_RELEASE_URL}?{urllib.parse.urlencode(params)}")


def _quote(value: str) -> str:
    """A Lucene phrase: the characters that would end or break it are dropped."""
    return '"' + "".join(c for c in value if c not in '"\\') + '"'


def find_releases(title: str, artist: str, fetch: Fetch) -> list[tuple[str, str, str, int | None]]:
    """[(mbid, title, artist, year)] of the releases MusicBrainz finds, best first."""
    query = f"release:{_quote(title)}"
    if artist.strip():
        query += f" AND artist:{_quote(artist)}"
    data = _mb_get(fetch, {"query": query, "fmt": "json", "limit": MAX_CANDIDATES})
    out = []
    for r in data.get("releases", []) if isinstance(data, dict) else []:
        if not isinstance(r, dict) or not isinstance(r.get("id"), str):
            continue
        credit = "".join(
            (c.get("name") or "") + (c.get("joinphrase") or "")
            for c in r.get("artist-credit") or []
            if isinstance(c, dict)
        )
        date = r.get("date") or ""
        year = int(date[:4]) if date[:4].isdigit() else None
        out.append((r["id"], r.get("title") or "", credit, year))
    return out


def search_online(mbid: str | None, title: str, artist: str, fetch: Fetch = http_get) -> Found | None:
    """The first front cover the Cover Art Archive has: for the album's MusicBrainz release id if
    it has one (and no other title or artist was asked for), else for the releases a search finds."""
    candidates: list[tuple[str, str, str, int | None]] = []
    if mbid:
        candidates.append((mbid, title, artist, None))
    try:
        if not candidates:
            candidates = find_releases(title, artist, fetch)
        for c_mbid, c_title, c_artist, c_year in candidates:
            image = fetch(CAA_FRONT_URL.format(mbid=urllib.parse.quote(c_mbid)))
            if image and len(image) <= MAX_IMAGE_BYTES:
                return Found(c_mbid, c_title, c_artist, c_year, image)
    except (OSError, ValueError) as e:  # URLError, timeouts, broken JSON
        raise BadRequest("the cover search is not reachable") from e
    return None


def preview(found: Found) -> str:
    return "data:image/jpeg;base64," + base64.b64encode(found.image).decode()


def album_row(conn: Connection, album_id: int):
    row = conn.execute(
        select(
            albums.c.id, albums.c.title, albums.c.mb_release_id, albums.c.album_artist_id, albums.c.custom_cover_id
        ).where(albums.c.id == album_id)
    ).first()
    if row is None:
        raise NotFound("album not found")
    return row


def artist_name(conn: Connection, artist_id: int) -> str:
    return conn.execute(select(artists.c.name).where(artists.c.id == artist_id)).scalar() or ""


def set_custom_cover(conn: Connection, album_id: int, rendered: tuple[str, int, int], source: str) -> str | None:
    """Makes the rendered image (hash, width, height) the album's cover. Returns the hash of the
    image it replaces when nothing else uses it anymore (for the caller to delete its files)."""
    row = album_row(conn, album_id)
    digest, width, height = rendered
    cover_id = conn.execute(select(covers.c.id).where(covers.c.hash == digest)).scalar()
    if cover_id is None:
        cover_id = conn.execute(
            insert(covers).values(hash=digest, source=source, width=width, height=height, created_at=now_ms())
        ).inserted_primary_key[0]
    conn.execute(update(albums).where(albums.c.id == album_id).values(custom_cover_id=cover_id))
    _refresh(conn, row)
    return drop_if_unused(conn, row.custom_cover_id) if row.custom_cover_id not in (None, cover_id) else None


def clear_custom_cover(conn: Connection, album_id: int) -> str | None:
    """Back to the scanner's cover. Returns the hash of the removed image if nothing else uses it."""
    row = album_row(conn, album_id)
    if row.custom_cover_id is None:
        return None
    conn.execute(update(albums).where(albums.c.id == album_id).values(custom_cover_id=None))
    _refresh(conn, row)
    return drop_if_unused(conn, row.custom_cover_id)


def _refresh(conn: Connection, row) -> None:
    refresh_albums(conn, {row.id})
    refresh_artists(conn, {row.album_artist_id})  # an artist without a picture shows an album cover
    bump_library_generation(conn)


def drop_if_unused(conn: Connection, cover_id: int) -> str | None:
    used = conn.execute(
        text(
            "SELECT 1 FROM tracks WHERE cover_id = :id OR folder_cover_id = :id"
            " UNION ALL SELECT 1 FROM albums WHERE cover_id = :id OR custom_cover_id = :id"
            " UNION ALL SELECT 1 FROM album_online_covers WHERE cover_id = :id"
            " UNION ALL SELECT 1 FROM artists WHERE cover_id = :id OR image_id = :id OR own_cover_id = :id"
            " UNION ALL SELECT 1 FROM artist_images WHERE web_cover_id = :id OR upload_cover_id = :id"
            " UNION ALL SELECT 1 FROM playlists WHERE cover_id = :id"
            " UNION ALL SELECT 1 FROM auto_playlist_custom_covers WHERE cover_id = :id LIMIT 1"
        ),
        {"id": cover_id},
    ).first()
    if used:
        return None
    digest = conn.execute(select(covers.c.hash).where(covers.c.id == cover_id)).scalar()
    conn.execute(covers.delete().where(covers.c.id == cover_id))
    return digest


def delete_files(store: CoverStore, digest: str | None) -> None:
    if digest:
        store.delete(digest)
