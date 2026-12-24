"""Audiobooks: correcting what the scan found, and the chapters of a track (services/audiobooks.py)."""

from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from audium.api.deps import current_user, get_db, require_admin
from audium.api.library_models import AlbumOut
from audium.api.models import Ok
from audium.db.engine import Database
from audium.db.pagination import fetch_ordered
from audium.db.schema import albums
from audium.services import audiobooks as svc
from audium.services import bookmarks as bookmark_svc
from audium.services.library import album_item, album_select, get_track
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


class ContinueOut(BaseModel):
    album: AlbumOut
    track_id: int = Field(description="The track the user left off in")
    position_ms: int
    updated_at: int


class Progress(BaseModel):
    position_ms: int = Field(ge=0, le=10**9)


@router.get(
    "/audiobooks/continue",
    response_model=list[ContinueOut],
    summary="The audiobooks the user has started, the one listened to last first",
)
def continue_listening(user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        places = bookmark_svc.continue_listening(conn, user.id)
        albums_by_id = {
            a["id"]: a
            for a in (
                album_item(r) for r in fetch_ordered(conn, album_select(), albums.c.id, [p["album_id"] for p in places])
            )
        }
    return [
        {"album": albums_by_id[p["album_id"]], **{k: p[k] for k in ("track_id", "position_ms", "updated_at")}}
        for p in places
        if p["album_id"] in albums_by_id
    ]


@router.put(
    "/tracks/{track_id}/progress",
    response_model=Ok,
    summary="Remember where the user is in a track (the bookmark Subsonic apps share)",
)
def save_progress(track_id: int, body: Progress, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        bookmark_svc.save(conn, user.id, track_id, body.position_ms, None)
    return Ok()
