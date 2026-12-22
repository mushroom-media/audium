"""Audiobooks: correcting what the scan found, and the chapters of a track (services/audiobooks.py)."""

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from audium.api.deps import current_user, get_db, require_admin
from audium.db.engine import Database
from audium.services import audiobooks as svc
from audium.services.library import get_track
from audium.services.users import User

router = APIRouter(tags=["library"])


class AlbumKind(BaseModel):
    kind: Literal["music", "audiobook"] | None = Field(
        description="What the album is; null gives the decision back to the scan (library folder, genre, .m4b)"
    )


class AlbumKindOut(BaseModel):
    kind: Literal["music", "audiobook"]
    manual: bool = Field(description="An admin decided it; the scan leaves it as it is")


class ChapterOut(BaseModel):
    position: int
    title: str
    start_ms: int
    end_ms: int


@router.put(
    "/albums/{album_id}/kind", response_model=AlbumKindOut, summary="Mark an album as music or audiobook (admin)"
)
def set_album_kind(
    album_id: int, body: AlbumKind, _admin: User = Depends(require_admin), db: Database = Depends(get_db)
):
    with db.write() as conn:
        kind = svc.set_album_kind(conn, album_id, body.kind)
    return AlbumKindOut(kind=kind, manual=body.kind is not None)


@router.get(
    "/tracks/{track_id}/chapters",
    response_model=list[ChapterOut],
    summary="Chapters of a track (an .m4b with chapter marks); empty when it has none",
)
def track_chapters(track_id: int, _user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        get_track(conn, track_id)  # 404 for an unknown track
        return svc.track_chapters(conn, track_id)
