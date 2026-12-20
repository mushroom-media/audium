"""The picture of an artist, by an admin's hand: upload, remove, look for it again (services/artist_images.py)."""

import io

from fastapi import APIRouter, Depends, Request
from PIL import Image
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from audium.api.deps import get_db, get_settings, require_admin
from audium.api.library_models import ImageCreditOut
from audium.config import Settings
from audium.db.engine import Database
from audium.errors import BadRequest
from audium.scanner.covers import CoverStore
from audium.services import artist_images as svc
from audium.services.users import User

router = APIRouter(prefix="/artists", tags=["library"])

MAX_UPLOAD_BYTES = 10_000_000
_FORMATS = ("JPEG", "PNG", "WEBP")


class ArtistImageOut(BaseModel):
    cover: str | None = Field(description="Hash of the artist's own picture; null: none (the album cover shows)")
    source: str | None = Field(description="upload | folder (artist.jpg) | wikimedia; null: none or removed")
    locked: bool = Field(description="An admin removed the picture: the lookup leaves the artist alone")
    status: str | None = Field(description="The last lookup: found | none | error; null: not looked up yet")
    reason: str | None = Field(description="Why none: no_mbid | no_wikidata | no_image | unusable")
    credit: ImageCreditOut | None
    search_on: bool = Field(description="The lookup is switched on (MusicBrainz and Wikimedia)")


def _out(db: Database, artist_id: int) -> ArtistImageOut:
    with db.read() as conn:
        return ArtistImageOut(**svc.image_state(conn, artist_id))


def _finish(db: Database, settings: Settings, artist_id: int, dropped: list[str]) -> ArtistImageOut:
    store = CoverStore(settings.covers_dir)
    for digest in dropped:
        store.delete(digest)
    return _out(db, artist_id)


def _store(artist_id: int, data: bytes, db: Database, settings: Settings) -> ArtistImageOut:
    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt = img.format
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError):
        fmt = None
    if fmt not in _FORMATS:
        raise BadRequest("the picture must be a JPEG, PNG or WebP image")
    with db.read() as conn:
        svc.image_state(conn, artist_id)  # before spending time on the image: 404 for an unknown artist
    store = CoverStore(settings.covers_dir)
    rendered = store.ingest(data)
    if rendered is None:
        raise BadRequest("not a readable image")
    with db.write() as conn:
        dropped = svc.set_upload(conn, artist_id, rendered)
    return _finish(db, settings, artist_id, dropped)


@router.get(
    "/{artist_id}/image", response_model=ArtistImageOut, summary="Where the artist's picture comes from (admin)"
)
def get_artist_image(artist_id: int, _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    return _out(db, artist_id)


@router.post(
    "/{artist_id}/image",
    response_model=ArtistImageOut,
    summary="Upload the artist's picture (admin). The body is the image itself (JPEG, PNG or WebP).",
)
async def upload_artist_image(
    artist_id: int,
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
    return await run_in_threadpool(_store, artist_id, bytes(data), db, settings)


@router.delete(
    "/{artist_id}/image",
    response_model=ArtistImageOut,
    summary="Remove the artist's picture and stop looking for one (admin)",
)
def remove_artist_image(
    artist_id: int,
    _admin: User = Depends(require_admin),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    with db.write() as conn:
        dropped = svc.remove(conn, artist_id)
    return _finish(db, settings, artist_id, dropped)


@router.post(
    "/{artist_id}/image/search",
    response_model=ArtistImageOut,
    summary="Lift the removal and look for the picture again (admin)",
)
def search_artist_image_again(
    artist_id: int,
    _admin: User = Depends(require_admin),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    with db.write() as conn:
        svc.search_again(conn, artist_id)
    return _finish(db, settings, artist_id, [])
