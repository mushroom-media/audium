import re
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse

from audium.analysis import chart_covers
from audium.analysis.tasks import enqueue_autoplaylists
from audium.api.deps import current_user, get_db, get_settings, media_user, require_admin, viewer
from audium.api.library_models import (
    AlbumDetail,
    AlbumOut,
    ArtistCountryIn,
    ArtistDetailOut,
    ArtistInfoOut,
    ArtistOut,
    LetterOut,
    SearchOut,
    TrackDetail,
    TrackInfo,
    TrackOut,
)
from audium.api.models import Page
from audium.config import Settings
from audium.db.engine import Database
from audium.errors import BadRequest, NotFound
from audium.scanner.covers import SIZES, CoverStore
from audium.services import artist_musicbrainz, track_popularity
from audium.services import library as lib
from audium.services.track_info import track_info
from audium.services.users import User

router = APIRouter(tags=["library"])

Order = Literal["asc", "desc"]
HASH_RE = re.compile(r"^[0-9a-f]{32}$")
COVER_CACHE = "private, max-age=31536000, immutable"

LIMIT = Query(100, ge=1, le=500)
OFFSET = Query(0, ge=0, le=10_000_000, description="Jump to a position (ignored when cursor is set)")
CURSOR = Query(None, max_length=2048)
MAX_BY_IDS = 200
FILTER = Query(None, max_length=200, description="Keep only full-text matches (prefix, like /search), in list order")


@router.get("/tracks", response_model=Page[TrackOut])
def list_tracks(
    request: Request,
    sort: Literal["title", "added", "year"] = "title",
    order: Order | None = None,
    cursor: str | None = CURSOR,
    offset: int = OFFSET,
    limit: int = LIMIT,
    artist_id: int | None = None,
    q: str | None = FILTER,
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        items, next_cursor, total = lib.list_tracks(
            conn,
            request.app.state.counts,
            sort=sort,
            order=order,
            cursor=cursor,
            offset=offset,
            limit=limit,
            artist_id=artist_id,
            q=q,
        )
    return {"items": items, "next_cursor": next_cursor, "total": total}


@router.get("/tracks/ids", response_model=list[int], summary="All ids of a track list, in list order")
def list_track_ids(
    sort: Literal["title", "added", "year"] = "title",
    order: Order | None = None,
    artist_id: int | None = None,
    q: str | None = FILTER,
    favorite_albums: bool = Query(False, description="Only the tracks of your favorite albums"),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    fav_of = user.id if favorite_albums else None
    with db.read() as conn:
        return lib.track_ids(conn, sort=sort, order=order, artist_id=artist_id, q=q, favorite_albums_of=fav_of)


@router.get("/tracks/first", response_model=TrackOut | None, summary="The track a list starts with, or a random one")
def first_track(
    request: Request,
    sort: Literal["title", "added", "year"] = "title",
    order: Order | None = None,
    artist_id: int | None = None,
    q: str | None = FILTER,
    favorite_albums: bool = Query(False, description="Only the tracks of your favorite albums"),
    shuffle: bool = Query(False, description="A random track of the list instead of its first"),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    fav_of = user.id if favorite_albums else None
    with db.read() as conn:
        return lib.first_track(
            conn,
            request.app.state.counts,
            sort=sort,
            order=order,
            artist_id=artist_id,
            q=q,
            favorite_albums_of=fav_of,
            shuffle=shuffle,
        )


@router.get("/tracks/by-ids", response_model=list[TrackOut], summary="Tracks by id, in the given order")
def tracks_by_ids(
    ids: list[int] = Query([], max_length=MAX_BY_IDS),
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return lib.tracks_by_ids(conn, ids)


@router.get("/tracks/letters", response_model=list[LetterOut], summary="A-Z index of the tracks sorted by title")
def track_letters(
    request: Request,
    q: str | None = FILTER,
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return request.app.state.counts.remember(conn, f"letters:tracks:{q}", lambda: lib.track_letters(conn, q))


@router.get("/tracks/{track_id}", response_model=TrackDetail)
def get_track(track_id: int, _user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return lib.get_track(conn, track_id)


@router.get("/tracks/{track_id}/info", response_model=TrackInfo, summary="Tags, file, genres, analysis and own plays")
def get_track_info(track_id: int, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return track_info(conn, user.id, track_id)


@router.get("/albums", response_model=Page[AlbumOut])
def list_albums(
    request: Request,
    sort: Literal["title", "artist", "year", "added"] = "title",
    order: Order | None = None,
    cursor: str | None = CURSOR,
    offset: int = OFFSET,
    limit: int = LIMIT,
    artist_id: int | None = Query(None, description="Albums whose album artist this is"),
    appears_on: int | None = Query(None, description="Albums of other artists with tracks by this artist"),
    year_from: int | None = Query(None, ge=0, le=3000),
    year_to: int | None = Query(None, ge=0, le=3000),
    kind: Literal["music", "audiobook"] | None = Query(None, description="Only music or only audiobooks"),
    q: str | None = FILTER,
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        items, next_cursor, total = lib.list_albums(
            conn,
            request.app.state.counts,
            sort=sort,
            order=order,
            cursor=cursor,
            offset=offset,
            limit=limit,
            artist_id=artist_id,
            appears_on=appears_on,
            year_from=year_from,
            year_to=year_to,
            kind=kind,
            q=q,
        )
    return {"items": items, "next_cursor": next_cursor, "total": total}


@router.get("/albums/letters", response_model=list[LetterOut], summary="A-Z index of the albums (ascending sort)")
def album_letters(
    request: Request,
    sort: Literal["title", "artist"] = "title",
    q: str | None = FILTER,
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        key = f"letters:albums:{sort}:{q}"
        return request.app.state.counts.remember(conn, key, lambda: lib.album_letters(conn, sort, q))


@router.get("/albums/{album_id}", response_model=AlbumDetail)
def get_album(album_id: int, _user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return lib.get_album(conn, album_id)


@router.get("/artists", response_model=Page[ArtistOut])
def list_artists(
    request: Request,
    sort: Literal["name"] = "name",
    order: Order | None = None,
    cursor: str | None = CURSOR,
    offset: int = OFFSET,
    limit: int = LIMIT,
    role: Literal["album", "all"] = Query("album", description="album: album artists only"),
    q: str | None = FILTER,
    _user: User = Depends(viewer),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        items, next_cursor, total = lib.list_artists(
            conn,
            request.app.state.counts,
            sort=sort,
            order=order,
            cursor=cursor,
            offset=offset,
            limit=limit,
            role=role,
            q=q,
        )
    return {"items": items, "next_cursor": next_cursor, "total": total}


@router.get("/artists/letters", response_model=list[LetterOut], summary="A-Z index of the artists")
def artist_letters(
    request: Request,
    role: Literal["album", "all"] = Query("album", description="album: album artists only"),
    q: str | None = FILTER,
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        key = f"letters:artists:{role}:{q}"
        return request.app.state.counts.remember(conn, key, lambda: lib.artist_letters(conn, role, q))


@router.get("/artists/{artist_id}", response_model=ArtistDetailOut)
def get_artist(artist_id: int, _user: User = Depends(viewer), db: Database = Depends(get_db)):
    with db.read() as conn:
        return lib.get_artist(conn, artist_id)


@router.get(
    "/artists/{artist_id}/top-tracks",
    response_model=list[TrackOut],
    summary="The artist's most played tracks in the library (ListenBrainz); empty without data",
)
def get_artist_top_tracks(
    artist_id: int,
    limit: int = Query(5, ge=1, le=20),
    _user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return lib.tracks_by_ids(conn, track_popularity.top_track_ids(conn, artist_id, limit))


@router.get("/artists/{artist_id}/info", response_model=ArtistInfoOut, summary="Country and genres of an artist")
def get_artist_info(artist_id: int, _user: User = Depends(viewer), db: Database = Depends(get_db)):
    with db.read() as conn:
        return lib.get_artist_info(conn, artist_id)


@router.put(
    "/artists/{artist_id}/country", response_model=ArtistInfoOut, summary="Set or take back the country (admin)"
)
def set_artist_country(
    artist_id: int, body: ArtistCountryIn, _admin: User = Depends(require_admin), db: Database = Depends(get_db)
):
    if body.country is not None and artist_musicbrainz.valid_country(body.country) is None:
        raise BadRequest("country must be the ISO 3166-1 code of a country, e.g. SE")
    with db.write() as conn:
        if not artist_musicbrainz.set_country(conn, artist_id, body.country):
            raise NotFound("artist not found")
        enqueue_autoplaylists(conn)  # the playlists "Musik aus <Land>" follow the country
        return lib.get_artist_info(conn, artist_id)


@router.get("/search", response_model=SearchOut, summary="Prefix search over titles, artists and albums")
def search(
    q: str = Query(..., max_length=200),
    types: str = Query("track,album,artist", description="Comma-separated: track, album, artist"),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0, le=10_000),
    _user: User = Depends(viewer),
    db: Database = Depends(get_db),
):
    wanted = [t.strip() for t in types.split(",") if t.strip()]
    if not wanted or any(t not in lib.SEARCH_TYPES for t in wanted):
        raise BadRequest("types must be a comma-separated subset of track, album, artist")
    with db.read() as conn:
        return lib.search_all(conn, q, wanted, limit, offset)


@router.get(
    "/flags/{country}",
    response_class=FileResponse,
    summary="A country's flag (PNG, 128 x 96), for the country tiles of Discover. Cached forever.",
)
def flag(country: str, _user: User = Depends(media_user)):
    # Only the two letters of a list's country code ("de", "uk"): nothing else reaches the disk.
    path = chart_covers.flag_path(country) if re.fullmatch(r"[a-z]{2}", country) else None
    if path is None:
        raise NotFound("flag not found")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": COVER_CACHE})


@router.get(
    "/covers/{digest}/{size}",
    response_class=FileResponse,
    summary="Cover thumbnail (WebP). The URL never changes for an image, so it is cached forever.",
)
def cover(
    digest: str,
    size: int,
    _user: User = Depends(media_user),
    settings: Settings = Depends(get_settings),
):
    if not HASH_RE.match(digest) or size not in SIZES:
        raise NotFound("cover not found")
    path = CoverStore(settings.covers_dir).path(digest, size)
    if not path.is_file():
        raise NotFound("cover not found")
    return FileResponse(
        path,
        media_type="image/webp",
        headers={"Cache-Control": COVER_CACHE, "ETag": f'"{digest}-{size}"'},
    )
