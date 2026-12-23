from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from audium.api.deps import current_user, get_db, get_settings
from audium.api.models import Ok
from audium.api.playlist_models import (
    CoverChoice,
    DuplicatesCheck,
    DuplicatesOut,
    ImportPreview,
    ItemMove,
    ItemsAdd,
    ItemsChanged,
    ItemsRemove,
    PlaylistCreate,
    PlaylistImport,
    PlaylistItemsPage,
    PlaylistOut,
    PlaylistUpdate,
    ShareOut,
    ShareSet,
    SubscriptionOut,
)
from audium.config import Settings
from audium.db.engine import Database
from audium.errors import BadRequest
from audium.scanner.covers import CoverStore
from audium.services import playlist_io
from audium.services import playlists as svc
from audium.services import subscriptions as subscription_service
from audium.services.permissions import require_playlist
from audium.services.users import User

router = APIRouter(prefix="/playlists", tags=["playlists"])

MAX_COVER_BYTES = 10_000_000

IF_MATCH = Header(None, alias="If-Match", description="Expected playlist version; 409 if it changed")


def _version(if_match: str | None) -> int | None:
    if if_match is None:
        return None
    try:
        return int(if_match.strip().strip('"').removeprefix("W/").strip('"'))
    except ValueError as exc:
        raise BadRequest("If-Match must be a playlist version number") from exc


def _publish(request: Request, *events) -> None:
    request.app.state.bus.publish(*events)


@router.get("", response_model=list[PlaylistOut | SubscriptionOut], summary="Playlists you can see")
def list_playlists(
    scope: Literal["all", "mine", "shared", "public"] = "all",
    limit: int = Query(500, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    include: Literal["subscriptions"] | None = Query(
        None, description="subscriptions: also your saved auto-playlists (kind subscription), after your playlists"
    ),
    placeholders: bool = Query(False, description="Count your own placeholders (own_placeholders); else 0."),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        out = svc.list_playlists(conn, user, scope, limit, offset, placeholders)
        if include == "subscriptions" and offset == 0:
            out += subscription_service.list_subscriptions(conn, user)
    return out


@router.post("", response_model=PlaylistOut, status_code=201)
def create_playlist(
    body: PlaylistCreate, request: Request, user: User = Depends(current_user), db: Database = Depends(get_db)
):
    with db.write() as conn:
        out, event = svc.create_playlist(
            conn,
            user,
            body.name,
            body.description,
            body.visibility,
            body.track_ids,
            body.rule,
            body.fill_rule,
            local_refs=body.local_refs,
        )
    _publish(request, event)
    return out


@router.get("/{playlist_id}", response_model=PlaylistOut)
def get_playlist(
    playlist_id: int,
    placeholders: bool = Query(False, description="Count your own placeholders (own_placeholders); else 0."),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return svc.get_playlist(conn, user, playlist_id, placeholders)


@router.patch("/{playlist_id}", response_model=PlaylistOut, summary="Rename, change rule, fill anew (owner)")
def update_playlist(
    playlist_id: int,
    body: PlaylistUpdate,
    request: Request,
    if_match: str | None = IF_MATCH,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.write() as conn:
        out, event = svc.update_playlist(
            conn,
            user,
            playlist_id,
            name=body.name,
            description=body.description,
            visibility=body.visibility,
            rule=body.rule,
            fill_rule=body.fill_rule,
            track_ids=body.track_ids,
            if_version=_version(if_match),
        )
    _publish(request, event)
    return out


@router.put("/{playlist_id}/cover", response_model=PlaylistOut, summary="Pick a built-in cover or reset it (owner)")
def choose_cover(
    playlist_id: int,
    body: CoverChoice,
    request: Request,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.write() as conn:
        out, event = svc.set_cover(conn, user, playlist_id, preset=body.preset)
    _publish(request, event)
    return out


@router.post(
    "/{playlist_id}/cover",
    response_model=PlaylistOut,
    summary="Upload a cover image (owner). The body is the image itself (JPEG, PNG, WebP, ...).",
)
async def upload_cover(
    playlist_id: int,
    request: Request,
    preset: int | None = Query(
        None, ge=1, le=25, description="The built-in design the image was drawn from (the web UI draws it)"
    ),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    data = await read_cover_body(request)
    return await run_in_threadpool(_store_upload, playlist_id, data, preset, request, user, db, settings)


async def read_cover_body(request: Request) -> bytes:
    """The uploaded image (the request body), at most MAX_COVER_BYTES. Also for the admin's covers
    of auto-playlists (api/discover.py)."""
    too_big = f"the image must be smaller than {MAX_COVER_BYTES // 1_000_000} MB"
    if int(request.headers.get("content-length") or 0) > MAX_COVER_BYTES:
        raise BadRequest(too_big)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_COVER_BYTES:
            raise BadRequest(too_big)
    return bytes(data)


def _store_upload(
    playlist_id: int, data: bytes, preset: int | None, request: Request, user: User, db: Database, settings: Settings
):
    with db.read() as conn:
        require_playlist(conn, user, playlist_id, "manage")  # before spending time on the image
    rendered = CoverStore(settings.covers_dir).ingest(data)
    if rendered is None:
        raise BadRequest("not a readable image")
    with db.write() as conn:
        out, event = svc.set_cover(conn, user, playlist_id, preset=preset, upload=rendered)
    _publish(request, event)
    return out


@router.delete("/{playlist_id}", response_model=Ok, summary="Delete (owner)")
def delete_playlist(
    playlist_id: int, request: Request, user: User = Depends(current_user), db: Database = Depends(get_db)
):
    with db.write() as conn:
        event = svc.delete_playlist(conn, user, playlist_id)
    _publish(request, event)
    return Ok()


@router.get("/{playlist_id}/items", response_model=PlaylistItemsPage)
def list_items(
    playlist_id: int,
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    placeholders: bool = Query(
        False,
        description=(
            "Also your own placeholders (items without a track, with local_ref) for the app that can resolve them. "
            "Never anybody else's; without it none are listed or counted."
        ),
    ),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        items, total = svc.list_items(conn, user, playlist_id, limit, offset, placeholders)
        version = svc.get_playlist(conn, user, playlist_id)["version"]
    return {"items": items, "total": total, "version": version}


@router.post("/{playlist_id}/items", response_model=ItemsChanged, summary="Add tracks (owner, editor)")
def add_items(
    playlist_id: int,
    body: ItemsAdd,
    request: Request,
    if_match: str | None = IF_MATCH,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    if body.position == "after" and body.after_item_id is None:
        raise BadRequest("after_item_id is required with position=after")
    if not body.track_ids and not body.local_refs:
        raise BadRequest("track_ids or local_refs must not be empty")
    with db.write() as conn:
        item_ids, version, event = svc.add_items(
            conn,
            user,
            playlist_id,
            body.track_ids,
            after_item_id=body.after_item_id if body.position == "after" else None,
            at_end=body.position == "end",
            if_version=_version(if_match),
            local_refs=body.local_refs,
            skip_duplicates=body.duplicates == "skip",
        )
    if event is not None:
        _publish(request, event)
    return {"version": version, "item_ids": item_ids}


@router.post(
    "/{playlist_id}/items/duplicates",
    response_model=DuplicatesOut,
    summary="Which of these tracks are in the playlist already (owner, editor)",
)
def check_duplicates(
    playlist_id: int, body: DuplicatesCheck, user: User = Depends(current_user), db: Database = Depends(get_db)
):
    with db.read() as conn:
        return {"track_ids": svc.existing_tracks(conn, user, playlist_id, body.track_ids)}


@router.put("/{playlist_id}/saved", status_code=204, summary="Heart the Mix der Woche (owner)")
def save_mix(playlist_id: int, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        svc.set_saved(conn, user, playlist_id, True)


@router.delete("/{playlist_id}/saved", status_code=204, summary="Take the heart back (owner)")
def unsave_mix(playlist_id: int, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        svc.set_saved(conn, user, playlist_id, False)


@router.post("/{playlist_id}/items/remove", response_model=ItemsChanged, summary="Remove items (owner, editor)")
def remove_items(
    playlist_id: int,
    body: ItemsRemove,
    request: Request,
    if_match: str | None = IF_MATCH,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.write() as conn:
        version, event = svc.remove_items(conn, user, playlist_id, body.item_ids, _version(if_match))
    _publish(request, event)
    return {"version": version}


@router.post("/{playlist_id}/items/{item_id}/move", response_model=ItemsChanged, summary="Reorder (owner, editor)")
def move_item(
    playlist_id: int,
    item_id: int,
    body: ItemMove,
    request: Request,
    if_match: str | None = IF_MATCH,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.write() as conn:
        version, event = svc.move_item(conn, user, playlist_id, item_id, body.after_item_id, _version(if_match))
    _publish(request, event)
    return {"version": version}


@router.get("/{playlist_id}/shares", response_model=list[ShareOut])
def list_shares(playlist_id: int, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return svc.list_shares(conn, user, playlist_id)


@router.put("/{playlist_id}/shares/{user_id}", response_model=list[ShareOut], summary="Share with a user (owner)")
def set_share(
    playlist_id: int,
    user_id: int,
    body: ShareSet,
    request: Request,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.write() as conn:
        shares, event = svc.set_share(conn, user, playlist_id, user_id, body.role)
    _publish(request, event)
    return shares


@router.delete("/{playlist_id}/shares/{user_id}", response_model=list[ShareOut], summary="Stop sharing (owner)")
def remove_share(
    playlist_id: int,
    user_id: int,
    request: Request,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.write() as conn:
        shares, event = svc.remove_share(conn, user, playlist_id, user_id)
    _publish(request, event)
    return shares


@router.post("/{playlist_id}/leave", response_model=Ok, summary="Remove a playlist shared with you from your list")
def leave(playlist_id: int, request: Request, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        event = svc.leave_share(conn, user, playlist_id)
    _publish(request, event)
    return Ok()


# --- files: import and export ------------------------------------------------------------------


async def _read_file(request: Request) -> bytes:
    """The uploaded file (the request body), at most playlist_io.MAX_BYTES."""
    too_big = f"the file is larger than {playlist_io.MAX_BYTES // 1_000_000} MB"
    if int(request.headers.get("content-length") or 0) > playlist_io.MAX_BYTES:
        raise BadRequest(too_big)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > playlist_io.MAX_BYTES:
            raise BadRequest(too_big)
    return bytes(data)


def _preview(filename: str, data: bytes, db: Database) -> dict:
    parsed = playlist_io.parse(filename, data)
    with db.read() as conn:  # the library is read once; the matching below does not hold the database
        matcher = playlist_io.Matcher(conn, parsed.entries)
    results = playlist_io.match_all(matcher, parsed.entries)
    ids = {r.hit.track_id for r in results if r.hit}
    with db.read() as conn:
        known = playlist_io.import_tracks(conn, ids)
    entries = []
    for r in results:
        artist, title = playlist_io.shown(r.entry)
        found = known.get(r.hit.track_id) if r.hit else None
        status = "missing" if found is None else "found" if r.hit.sure else "unsure"
        entries.append({"artist": artist, "title": title, "status": status, "track": found})
    count = {s: sum(1 for e in entries if e["status"] == s) for s in ("found", "unsure", "missing")}
    return {"format": parsed.format, "name": parsed.name or "", "total": len(entries), **count, "entries": entries}


@router.post(
    "/import/preview",
    response_model=ImportPreview,
    summary="Match a playlist file (M3U, M3U8, CSV, XSPF) with the library; nothing is saved",
)
async def import_preview(
    request: Request,
    filename: str = Query("", max_length=255, description="The file's name; its extension helps to tell the format"),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    """The body is the file itself. Every entry says whether the library has it, has something that
    looks like it (unsure), or lacks it; the web UI lets the user check that, then POST /playlists/import."""
    data = await _read_file(request)
    return await run_in_threadpool(_preview, filename, data, db)


@router.post(
    "/import",
    response_model=PlaylistOut,
    status_code=201,
    summary="Make a playlist of your own from tracks the preview found",
)
def import_playlist(
    body: PlaylistImport, request: Request, user: User = Depends(current_user), db: Database = Depends(get_db)
):
    with db.write() as conn:
        out, event = svc.create_playlist(conn, user, body.name, body.description, "private", body.track_ids)
    _publish(request, event)
    return out


EXPORTS = {
    "m3u8": ("audio/x-mpegurl; charset=utf-8", "m3u8"),
    "csv": ("text/csv; charset=utf-8", "csv"),
}


@router.get("/{playlist_id}/export", summary="The playlist as a file: M3U8 (paths relative to the music folder) or CSV")
def export_playlist(
    playlist_id: int,
    format: Literal["m3u8", "csv"] = "m3u8",
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        row, _ = require_playlist(conn, user, playlist_id, "view")
        rows, prefixes = playlist_io.export_rows(conn, playlist_id)
    body = playlist_io.export_m3u8(row.name, rows, prefixes) if format == "m3u8" else playlist_io.export_csv(rows)
    media_type, extension = EXPORTS[format]
    name = playlist_io.file_name(row.name, extension)
    plain_name = name.encode("ascii", "replace").decode().replace("?", "_")  # for clients without filename*
    return Response(
        body,
        media_type=media_type,
        headers={
            "Content-Disposition": f"attachment; filename=\"{plain_name}\"; filename*=UTF-8''{quote(name)}",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
