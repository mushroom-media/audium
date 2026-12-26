"""Album covers set by an admin: upload, search online, take a found one, remove (services/album_covers.py)."""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from audium.api.deps import get_db, get_settings, require_admin
from audium.config import Settings
from audium.db.engine import Database
from audium.db.schema import albums, covers
from audium.errors import BadRequest, NotFound
from audium.scanner.covers import CoverStore
from audium.services import album_cover_scan as scan
from audium.services import album_covers as svc
from audium.services.users import User

router = APIRouter(prefix="/albums", tags=["library"])

MAX_UPLOAD_BYTES = 10_000_000


class AlbumCoverOut(BaseModel):
    cover: str | None = Field(description="Hash of the cover the album shows now")
    custom_cover: bool = Field(
        description="An admin set it (upload or online); removing it brings the scanned one back"
    )


class CoverSearch(BaseModel):
    title: str | None = Field(None, max_length=300, description="Instead of the album's title")
    artist: str | None = Field(None, max_length=300, description="Instead of the album artist")


class CoverFound(BaseModel):
    mbid: str = Field(description="MusicBrainz release id; PUT .../cover/online takes it")
    title: str
    artist: str
    year: int | None
    preview: str = Field(description="The image as a data: URL")


class CoverSearchOut(BaseModel):
    title: str = Field(description="What was searched for (prefills the form when nothing was found)")
    artist: str
    found: CoverFound | None


class OnlineChoice(BaseModel):
    mbid: str = Field(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def _out(db: Database, album_id: int) -> AlbumCoverOut:
    with db.read() as conn:
        row = conn.execute(
            select(covers.c.hash, albums.c.custom_cover_id)
            .select_from(albums.outerjoin(covers, covers.c.id == albums.c.cover_id))
            .where(albums.c.id == album_id)
        ).first()
    if row is None:
        raise NotFound("album not found")
    return AlbumCoverOut(cover=row.hash, custom_cover=row.custom_cover_id is not None)


def _store(album_id: int, data: bytes, source: str, db: Database, settings: Settings) -> AlbumCoverOut:
    store = CoverStore(settings.covers_dir)
    with db.read() as conn:
        svc.album_row(conn, album_id)  # before spending time on the image
    rendered = store.ingest(data)
    if rendered is None:
        raise BadRequest("not a readable image")
    with db.write() as conn:
        replaced = svc.set_custom_cover(conn, album_id, rendered, source)
    svc.delete_files(store, replaced)
    return _out(db, album_id)


@router.post(
    "/{album_id}/cover",
    response_model=AlbumCoverOut,
    summary="Upload the album's cover (admin). The body is the image itself (JPEG, PNG, WebP, ...).",
)
async def upload_album_cover(
    album_id: int,
    request: Request,
    _admin: User = Depends(require_admin),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    too_big = f"the image must be smaller than {MAX_UPLOAD_BYTES // 1_000_000} MB"
    if int(request.headers.get("content-length") or 0) > MAX_UPLOAD_BYTES:
        raise BadRequest(too_big)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_UPLOAD_BYTES:
            raise BadRequest(too_big)
    return await run_in_threadpool(_store, album_id, bytes(data), "upload", db, settings)


@router.post(
    "/{album_id}/cover/search",
    response_model=CoverSearchOut,
    summary="Look for the album's cover online (admin): MusicBrainz and the Cover Art Archive. Stores nothing.",
)
def search_album_cover(
    album_id: int, body: CoverSearch, _admin: User = Depends(require_admin), db: Database = Depends(get_db)
):
    with db.read() as conn:
        row = svc.album_row(conn, album_id)
        album_artist = svc.artist_name(conn, row.album_artist_id)
    title = (body.title or "").strip() or row.title
    artist = (body.artist if body.artist is not None else album_artist).strip()
    # The release id in the tags is only right for the album as it is, not for another search.
    asked_other = title != row.title or artist != album_artist
    found = svc.search_online(None if asked_other else row.mb_release_id, title, artist, fetch=svc.http_get)
    return CoverSearchOut(
        title=title,
        artist=artist,
        found=CoverFound(
            mbid=found.mbid, title=found.title, artist=found.artist, year=found.year, preview=svc.preview(found)
        )
        if found
        else None,
    )


@router.put("/{album_id}/cover/online", response_model=AlbumCoverOut, summary="Take a cover found online (admin)")
def take_online_cover(
    album_id: int,
    body: OnlineChoice,
    _admin: User = Depends(require_admin),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    with db.read() as conn:
        svc.album_row(conn, album_id)
    found = svc.search_online(body.mbid, "", "", fetch=svc.http_get)
    if found is None:
        raise NotFound("cover not found")
    return _store(album_id, found.image, "online", db, settings)


@router.delete(
    "/{album_id}/cover",
    response_model=AlbumCoverOut,
    summary="Remove the cover set by hand or fetched by the scan (admin)",
)
def remove_album_cover(
    album_id: int,
    _admin: User = Depends(require_admin),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    with db.write() as conn:
        if svc.album_row(conn, album_id).custom_cover_id is not None:
            removed = svc.clear_custom_cover(conn, album_id)
        else:  # no cover by hand: maybe the one the scan fetched (the album is then left alone by the scan)
            removed = scan.remove_fetched(conn, album_id)
    svc.delete_files(CoverStore(settings.covers_dir), removed)
    return _out(db, album_id)
