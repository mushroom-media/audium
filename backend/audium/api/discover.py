"""Auto-playlists, rules, similar tracks and radio."""

import json
from typing import Literal

import numpy as np
from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import exists, func, select
from starlette.concurrency import run_in_threadpool

from audium.analysis import autoplaylists, rules, sources, taste, why
from audium.analysis.similarity import Blend, blend, group_radio, radio
from audium.analysis.tasks import analysis_stats, enqueue_analysis, enqueue_autoplaylists
from audium.api.deps import current_user, get_db, get_settings, require_admin, viewer
from audium.api.library_models import TrackOut
from audium.api.models import Ok
from audium.api.playlist_models import PlaylistOut
from audium.api.playlists import read_cover_body
from audium.config import Settings
from audium.db.engine import Database
from audium.db.pagination import fetch_ordered
from audium.db.schema import artist_similar, genres, library_roots, styles, track_artists, track_features, tracks
from audium.db.state import set_state
from audium.errors import BadRequest, Conflict, NotFound
from audium.i18n import tr, user_language
from audium.scanner.covers import CoverStore
from audium.services import auto as auto_service
from audium.services import auto_downloads, never_heard, similar_artists, track_popularity
from audium.services import discover as discover_service
from audium.services import subscriptions as subscription_service
from audium.services.library import track_item, track_select
from audium.services.users import User

router = APIRouter(tags=["discover"])
admin = APIRouter(prefix="/admin", tags=["admin: discover"])


class GenreOut(BaseModel):
    name: str
    slug: str
    track_count: int


class AutoPlaylistOut(BaseModel):
    id: int
    key: str
    generator: str = Field(description="family | tag | country | rule | cluster | sound | chart | custom")
    origin: str = Field(
        description="tags (genre/year tags) | features (tempo, energy, ...) | styles (sound recognition)"
        " | lists (a published list: charts, awards) | custom"
    )
    detected_tracks: int | None = Field(
        None, description="Genre playlists: tracks in there by a detected genre because they had no genre tag"
    )
    list_size: int | None = Field(None, description="Playlists from a list: entries in the list (track_count found)")
    name: str
    description: str | None
    track_count: int
    duration_ms: int
    cover: str | None
    generated_at: int | None
    rule: dict | None
    season: dict[str, str] | None = Field(
        None, description='Playlists from a list with a season: {"from": "MM-DD", "to": "MM-DD"}, both days included'
    )
    in_season: bool | None = Field(
        None, description="Within its season today (then suggested on Discover); null without a season"
    )
    status: str | None = Field(None, description="Admins only: suggested | published | dismissed")
    access: str | None = Field(None, description="Admins only: all | restricted | admin_only")
    user_ids: list[int] | None = Field(None, description="Admins only: users with access when restricted")
    custom_cover: bool | None = Field(
        None, description="Admins only: the cover is the admin's (for everybody); resetting brings audium's back"
    )
    cover_preset: int | None = Field(
        None, description="Admins only: the built-in design (1-25) the admin's cover was drawn from"
    )
    cover_changeable: bool | None = Field(
        None, description="Admins only: the admin can set its cover (not for mixes: they change all the time)"
    )


class FamilyOut(BaseModel):
    name: str = Field(description='Broad genre, e.g. "Rock"')
    playlist: AutoPlaylistOut = Field(description="All tracks of the family")
    genres: list[AutoPlaylistOut] = Field(description="Its genre playlists, biggest first")
    plays: int = Field(description="Your plays in it over the last 90 days")


class GenreOverviewOut(BaseModel):
    families: list[FamilyOut] = Field(description="Most played by you first, then the biggest")
    others: list[AutoPlaylistOut] = Field(description="Genre playlists that belong to no family")


class RediscoverOut(BaseModel):
    type: Literal["album", "artist"]
    id: int
    name: str
    subtitle: str | None
    cover: str | None
    last_played: int = Field(description="Your last play of it (ms)")


class MissingEntryOut(BaseModel):
    artist: str
    title: str


class AutoItemOut(BaseModel):
    reason: str | None = Field(description='Why the track is in here, e.g. "128 BPM · hohe Energie"')
    track: TrackOut | None = Field(description="null: an entry of the list the library does not have")
    missing: MissingEntryOut | None = None


class AutoItemsPage(BaseModel):
    items: list[AutoItemOut]
    total: int


class FreezeIn(BaseModel):
    name: str | None = Field(None, max_length=200)


class RulePreviewIn(BaseModel):
    rule: dict
    tracks: int = Field(20, ge=0, le=rules.MAX_LIMIT, description="How many of the matching tracks to return")
    seed: int = Field(1, ge=0, le=2**31, description="Random order: another seed gives another selection")
    exclude: list[int] = Field(
        [], max_length=rules.MAX_LIMIT, description="Track ids left out (e.g. removed by hand); others take their place"
    )


class RulePreviewOut(BaseModel):
    count: int = Field(description="Matching tracks (up to the rule's limit)")
    tracks: list[TrackOut]
    needs_analysis: bool


class AutoUpdate(BaseModel):
    name: str | None = Field(None, max_length=200)
    description: str | None = Field(None, max_length=2000)
    status: str | None = None
    access: str | None = None
    user_ids: list[int] | None = None
    rule: dict | None = None


class AutoCreate(BaseModel):
    name: str = Field(max_length=200)
    description: str | None = Field(None, max_length=2000)
    rule: dict
    access: str = "all"


class GenreRules(BaseModel):
    min_artists: int = Field(description="A genre playlist needs at least this many artists")
    max_artist_share: float = Field(description="The biggest artist has at most this share of a genre (1 = no limit)")


class AutoSource(BaseModel):
    source: Literal["all", "sound"] = Field(
        description="all: tags, audio features and sound recognition | sound: only sound recognition"
        " (detected styles and mixes over the sound fingerprints)"
    )


class AnalysisStatus(BaseModel):
    backend: str = Field(description="essentia[+effnet][+moods] | none | unknown")
    waiting: str | None = Field(description='Why it may not run now: "paused", "window" (time window), or null')
    cpus: int = Field(description="CPU cores of the server")
    workers_default: int = Field(description="Processes for the setting 'default' (AUDIUM_ANALYSIS_WORKERS)")
    server_time: str = Field(description="HH:MM on the server's clock, which the time window uses")
    tracks: int
    analyzed: int
    failed: int
    pending: int
    fingerprints: int = Field(description="Tracks with a sound fingerprint (style detection), radio uses these")
    styles: int = Field(description="Tracks with at least one detected style")


class AnalysisFailure(BaseModel):
    track_id: int
    path: str
    error: str | None


class StationTrackOut(TrackOut):
    reason: str | None = Field(
        None, description='Admins only: why the track is in here, e.g. "Klingt ähnlich 70 % · Genre: Rock 30 %"'
    )


class SourceIn(BaseModel):
    on: bool | None = None
    weight: int | None = Field(None, ge=sources.MIN_WEIGHT, le=sources.MAX_WEIGHT)


class SourceOut(BaseModel):
    on: bool
    weight: int


class SourcesOut(BaseModel):
    sources: dict[str, SourceOut] = Field(description="sound | features | genre | artists | taste")
    options: dict[str, bool] = Field(description="smooth_tempo: avoid big tempo jumps between tracks")
    artists_pending: int = Field(description="Artists not yet asked for at ListenBrainz (while 'artists' is on)")
    artists_known: int = Field(description="Artists with similar artists from ListenBrainz")
    popularity_known_percent: int = Field(description="Percent of the tracks with a popularity from ListenBrainz")
    popularity_pending: int = Field(description="Tracks not yet asked for popularity (while 'artists' is on)")


def _tracks(conn, ids: list[int]) -> list[dict]:
    return [track_item(r) for r in fetch_ordered(conn, track_select(), tracks.c.id, ids)]


def _station(conn, station: Blend, user: User, own: str = "Eigener Titel") -> list[dict]:
    """The station's tracks; admins also get why each one is in there."""
    items = _tracks(conn, [t for t, _ in station.picks])
    if user.is_admin:
        reasons = why.describe(conn, station, own, user_language(conn, user.id))
        items = [{**item, "reason": reasons.get(item["id"])} for item in items]
    return items


@router.get("/genres", response_model=list[GenreOut], summary="Normalized genres with track counts")
def list_genres(_user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        rows = conn.execute(
            select(genres.c.name, genres.c.slug, genres.c.track_count)
            .where(genres.c.track_count > 0)
            .order_by(genres.c.track_count.desc(), genres.c.name)
            .limit(2000)
        ).all()
    return [GenreOut(**r._mapping) for r in rows]


class StyleOut(BaseModel):
    name: str
    genre: str | None = Field(description="The genre this style counts for")
    track_count: int


@router.get("/styles", response_model=list[StyleOut], summary="Detected styles with track counts")
def list_styles(_user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        rows = conn.execute(
            select(styles.c.name, styles.c.genre, styles.c.track_count)
            .where(styles.c.track_count > 0)
            .order_by(styles.c.track_count.desc(), styles.c.name)
        ).all()
    return [StyleOut(**r._mapping) for r in rows]


@router.get("/rules/fields", summary="Fields, operators and values for the rule editor")
def rule_fields(user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        lang = user_language(conn, user.id)
    return {"fields": rules.field_definitions(lang), "orders": list(rules.ORDERS), "max_limit": rules.MAX_LIMIT}


@router.post("/rules/preview", response_model=RulePreviewOut, summary="Try a rule before saving it")
def rule_preview(body: RulePreviewIn, _user: User = Depends(current_user), db: Database = Depends(get_db)):
    rule = rules.validate(body.rule)
    stmt = rules.query(rule, seed=body.seed, mixed=True)
    if body.exclude:
        stmt = stmt.where(tracks.c.id.not_in(body.exclude))
    with db.read() as conn:
        ids = [r[0] for r in conn.execute(stmt)]
        return {
            "count": len(ids),
            "tracks": _tracks(conn, ids[: body.tracks]),
            "needs_analysis": rules.uses_analysis(rule),
        }


@router.get("/tracks/{track_id}/similar", response_model=list[StationTrackOut], summary="Similar tracks")
def similar(
    track_id: int,
    request: Request,
    limit: int = Query(30, ge=1, le=200),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        if conn.execute(select(tracks.c.id).where(tracks.c.id == track_id)).first() is None:
            raise NotFound("track not found")
        return _station(conn, blend(conn, request.app.state.vectors, [track_id], limit, user.id), user)


# Continuing a station: the tracks it already played (only the latest MAX_EXCLUDE count).
MAX_EXCLUDE = 500
EXCLUDE = Query([], description="Track ids the station already played: continue it without them")


@router.get("/tracks/{track_id}/radio", response_model=list[StationTrackOut], summary="A station starting from a track")
def track_radio(
    track_id: int,
    request: Request,
    limit: int = Query(50, ge=5, le=300),
    exclude: list[int] = EXCLUDE,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        if conn.execute(select(tracks.c.id).where(tracks.c.id == track_id)).first() is None:
            raise NotFound("track not found")
        rng = np.random.default_rng()
        return _station(
            conn, radio(conn, request.app.state.vectors, track_id, limit, rng, exclude[-MAX_EXCLUDE:], user.id), user
        )


def _group_radio(
    conn, request: Request, user: User, members, limit: int, exclude: list[int], what: str, item_id: int
) -> list[dict]:
    seeds = list(conn.execute(select(tracks.c.id).where(members, tracks.c.missing_since.is_(None))).scalars())
    if not seeds:
        raise NotFound(f"{what} not found")
    rng = np.random.default_rng()
    station = group_radio(
        conn, request.app.state.vectors, seeds, limit, rng, exclude[-MAX_EXCLUDE:], user.id, f"{what}:{item_id}"
    )
    return _station(conn, station, user, "Vom Album" if what == "album" else "Vom Künstler")


@router.get(
    "/albums/{album_id}/radio",
    response_model=list[StationTrackOut],
    summary="A station from an album: similar music, about a quarter from the album itself",
)
def album_radio(
    album_id: int,
    request: Request,
    limit: int = Query(50, ge=5, le=300),
    exclude: list[int] = EXCLUDE,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return _group_radio(conn, request, user, tracks.c.album_id == album_id, limit, exclude, "album", album_id)


@router.get(
    "/artists/{artist_id}/radio",
    response_model=list[StationTrackOut],
    summary="A station from an artist: similar music, about a quarter by the artist",
)
def artist_radio(
    artist_id: int,
    request: Request,
    limit: int = Query(50, ge=5, le=300),
    exclude: list[int] = EXCLUDE,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    by_artist = exists().where(track_artists.c.track_id == tracks.c.id, track_artists.c.artist_id == artist_id)
    with db.read() as conn:
        return _group_radio(conn, request, user, by_artist, limit, exclude, "artist", artist_id)


class RadioSkipIn(BaseModel):
    track_id: int
    station: str = Field(description='The station it was skipped in: "track:3", "album:5" or "artist:2"')


@router.post(
    "/radio/skips",
    response_model=Ok,
    summary="A track skipped early in a radio station: it ranks lower in stations like that one",
)
def radio_skip(body: RadioSkipIn, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        taste.record_skip(conn, user.id, body.track_id, body.station)
    return {"ok": True}


@router.post(
    "/radio/dislikes",
    response_model=Ok,
    summary='A track marked "Mag ich nicht" in a radio station: it stays out of that one, ranks lower in those like it',
)
def radio_dislike(body: RadioSkipIn, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        taste.record_skip(conn, user.id, body.track_id, body.station, disliked=True)
    return {"ok": True}


@router.get("/discover/genres", response_model=GenreOverviewOut, summary="Broad genres with their genre playlists")
def discover_genres(user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return discover_service.genre_overview(conn, user)


@router.get(
    "/discover/rediscover",
    response_model=list[RediscoverOut],
    summary="Albums and artists you have not played for a while",
)
def discover_rediscover(
    limit: int = Query(8, ge=1, le=24), user: User = Depends(viewer), db: Database = Depends(get_db)
):
    with db.read() as conn:
        lang = user_language(conn, user.id)
        items = discover_service.rediscover(conn, user, limit)
    return [{**item, "subtitle": tr(lang, item["subtitle"])} if item["type"] == "artist" else item for item in items]


class NeverHeardThemeOut(BaseModel):
    key: str = Field(description='The playlist it comes from ("genre:jazz", "sound:ambient") or "like:<artist id>"')
    kind: Literal["genre", "sound", "similar"]
    name: str


class NeverHeardOut(BaseModel):
    theme: NeverHeardThemeOut | None = Field(description="null: nothing you have never played fits a theme yet")
    name: str
    description: str
    cover: str | None
    week_start: int = Field(description="This week began (ms): Monday early in the morning, server time")
    next_at: int = Field(description="The next playlist comes then (ms)")
    tracks: list[TrackOut]


@router.get(
    "/discover/never-heard",
    response_model=NeverHeardOut,
    summary="Your weekly playlist of tracks you have never played, around one theme",
)
def discover_never_heard(user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return never_heard.weekly(conn, user)


class AutoDownloadsIn(BaseModel):
    limit_mb: int = Field(ge=1, le=1_000_000, description="The space for the list, in MB (1 MB = 1,000,000 bytes)")
    exclude: list[int] = Field(
        [],
        max_length=50_000,
        description="Track ids the app has downloaded already (own downloads, playlists, favorites): never in the list",
    )


class AutoDownloadTrack(TrackOut):
    size: int = Field(description="File size in bytes")
    source: Literal["known", "discover", "fallback"] = Field(
        description="known: mixes and radios to what you play | discover: never played"
        " | fallback: charts, newest and random tracks, where the other two have too little"
    )


class AutoDownloadsOut(BaseModel):
    limit_bytes: int
    total_bytes: int = Field(description="Size of all tracks in the list, never over limit_bytes")
    little_taste: bool = Field(description="Too little played to follow: the list is charts, new and random tracks")
    tracks: list[AutoDownloadTrack] = Field(description="The three sources mixed (about 70 / 30), best to load first")


@router.post(
    "/discover/auto-downloads",
    response_model=AutoDownloadsOut,
    summary="Tracks an app downloads by itself for a given space, by your taste",
)
def discover_auto_downloads(
    body: AutoDownloadsIn,
    request: Request,
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return auto_downloads.suggest(
            conn, user, body.limit_mb * 1_000_000, set(body.exclude), request.app.state.vectors
        )


@router.get("/autoplaylists", response_model=list[AutoPlaylistOut], summary="Auto-playlists you can see")
def list_auto(
    status: str | None = Query(None, description="Admins: filter by status"),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        return auto_service.list_auto(conn, user, status if user.is_admin else None)


@router.put(
    "/autoplaylists/{auto_id}/subscription",
    response_model=Ok,
    summary="Save an auto-playlist or mix: it shows with your playlists and follows audium's playlist",
)
def subscribe(auto_id: int, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        subscription_service.subscribe(conn, user, auto_id)
    return Ok()


@router.delete(
    "/autoplaylists/subscriptions/{key}",
    response_model=Ok,
    summary="Stop saving an auto-playlist (also one that is not available any more), by its key",
)
def unsubscribe(key: str, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.write() as conn:
        subscription_service.unsubscribe(conn, user, key)
    return Ok()


@router.get("/autoplaylists/{auto_id}", response_model=AutoPlaylistOut)
def get_auto(auto_id: int, user: User = Depends(current_user), db: Database = Depends(get_db)):
    with db.read() as conn:
        return auto_service.get_auto(conn, user, auto_id)


@router.get("/autoplaylists/{auto_id}/items", response_model=AutoItemsPage)
def auto_items(
    auto_id: int,
    limit: int = Query(300, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    user: User = Depends(current_user),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        items, total = auto_service.list_items(conn, user, auto_id, limit, offset)
    return {"items": items, "total": total}


@router.post(
    "/autoplaylists/{auto_id}/freeze",
    response_model=PlaylistOut,
    status_code=201,
    summary="Save the current tracks as your own playlist",
)
def freeze(
    auto_id: int, body: FreezeIn, request: Request, user: User = Depends(current_user), db: Database = Depends(get_db)
):
    with db.write() as conn:
        out, event = auto_service.freeze(conn, user, auto_id, body.name)
    request.app.state.bus.publish(event)
    return out


# --- admin ---------------------------------------------------------------------------------


@admin.patch(
    "/autoplaylists/{auto_id}",
    response_model=AutoPlaylistOut,
    summary="Publish, hide, rename, restrict access, change a custom rule",
)
def admin_update(
    auto_id: int, body: AutoUpdate, admin_user: User = Depends(require_admin), db: Database = Depends(get_db)
):
    with db.write() as conn:
        auto_service.admin_update(conn, auto_id, **body.model_dump())
        return auto_service.get_auto(conn, admin_user, auto_id)


@admin.post(
    "/autoplaylists", response_model=AutoPlaylistOut, status_code=201, summary="Create an auto-playlist from a rule"
)
def admin_create(body: AutoCreate, admin_user: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        auto_id = auto_service.admin_create(conn, body.name, body.description, body.rule, body.access)
        return auto_service.get_auto(conn, admin_user, auto_id)


@admin.delete(
    "/autoplaylists/{auto_id}", response_model=Ok, summary="Delete (own rules) or dismiss (generated) an auto-playlist"
)
def admin_delete(auto_id: int, _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        auto_service.admin_delete(conn, auto_id)
    return Ok()


@admin.post(
    "/autoplaylists/{auto_id}/cover",
    response_model=AutoPlaylistOut,
    summary="Set the cover for everybody (not for mixes). The body is the image itself (JPEG, PNG, WebP, ...).",
)
async def admin_upload_cover(
    auto_id: int,
    request: Request,
    preset: int | None = Query(
        None, ge=1, le=25, description="The built-in design the image was drawn from (the web UI draws it)"
    ),
    admin_user: User = Depends(require_admin),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
):
    data = await read_cover_body(request)
    return await run_in_threadpool(_store_cover, auto_id, data, preset, admin_user, db, settings)


def _store_cover(auto_id: int, data: bytes, preset: int | None, admin_user: User, db: Database, settings: Settings):
    with db.read() as conn:
        row = auto_service.require(conn, auto_id)  # before spending time on the image
    if not auto_service.cover_changeable(row.key):
        raise BadRequest("mixes are made anew all the time and keep their own cover")
    rendered = CoverStore(settings.covers_dir).ingest(data)
    if rendered is None:
        raise BadRequest("not a readable image")
    with db.write() as conn:
        auto_service.set_custom_cover(conn, auto_id, rendered, preset)
        return auto_service.get_auto(conn, admin_user, auto_id)


@admin.delete(
    "/autoplaylists/{auto_id}/cover",
    response_model=AutoPlaylistOut,
    summary="Back to the cover audium makes for the playlist",
)
def admin_reset_cover(auto_id: int, admin_user: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        auto_service.clear_custom_cover(conn, auto_id)
        return auto_service.get_auto(conn, admin_user, auto_id)


class ExcludeOut(BaseModel):
    removed: int = Field(description="Tracks that went: the track itself and the ones that sound most like it")


@admin.post(
    "/autoplaylists/{auto_id}/exclusions/{track_id}",
    response_model=ExcludeOut,
    summary="Take a track out of the playlist for good (with the tracks that sound most like it)",
)
def admin_exclude(auto_id: int, track_id: int, _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        auto_service.require(conn, auto_id)
        if conn.execute(select(tracks.c.id).where(tracks.c.id == track_id)).first() is None:
            raise NotFound("track not found")
        return ExcludeOut(removed=autoplaylists.exclude(conn, auto_id, track_id))


@admin.get(
    "/autoplaylists/{auto_id}/exclusions",
    response_model=list[TrackOut],
    summary="Tracks the admin took out of the playlist",
)
def admin_exclusions(auto_id: int, _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.read() as conn:
        row = auto_service.require(conn, auto_id)
        ids = sorted(autoplaylists.excluded_ids(conn, row.key))
        return [track_item(r) for r in fetch_ordered(conn, track_select(), tracks.c.id, ids)]


@admin.delete(
    "/autoplaylists/{auto_id}/exclusions/{track_id}",
    response_model=Ok,
    summary="Let a track back in (it comes back with the next generation)",
)
def admin_include_again(
    auto_id: int, track_id: int, _admin: User = Depends(require_admin), db: Database = Depends(get_db)
):
    with db.write() as conn:
        row = auto_service.require(conn, auto_id)
        if autoplaylists.include_again(conn, auto_id, track_id) and row.generator != "custom":
            enqueue_autoplaylists(conn)
    return Ok()


@admin.post("/autoplaylists/regenerate", response_model=Ok, status_code=202, summary="Regenerate now")
def admin_regenerate(_admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        enqueue_autoplaylists(conn)
    return Ok()


@admin.get("/autoplaylists/source", response_model=AutoSource, summary="What auto-playlists are made from")
def admin_source(_admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.read() as conn:
        return AutoSource(source=autoplaylists.source(conn))


@admin.put("/autoplaylists/source", response_model=AutoSource, summary="Change the source and regenerate")
def admin_set_source(body: AutoSource, _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        if autoplaylists.source(conn) != body.source:
            set_state(conn, autoplaylists.SOURCE_STATE, body.source)
            enqueue_autoplaylists(conn)
    return body


@admin.get("/autoplaylists/genre-rules", response_model=GenreRules, summary="When a genre gets its own playlist")
def admin_genre_rules(_admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.read() as conn:
        return GenreRules(**autoplaylists.genre_rules(conn))


@admin.put("/autoplaylists/genre-rules", response_model=GenreRules, summary="Change the genre rules and regenerate")
def admin_set_genre_rules(body: GenreRules, _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    if body.min_artists not in autoplaylists.MIN_ARTISTS_CHOICES:
        raise BadRequest(f"min_artists: one of {autoplaylists.MIN_ARTISTS_CHOICES}")
    if body.max_artist_share not in autoplaylists.MAX_SHARE_CHOICES:
        raise BadRequest(f"max_artist_share: one of {autoplaylists.MAX_SHARE_CHOICES}")
    with db.write() as conn:
        if autoplaylists.genre_rules(conn) != body.model_dump():
            set_state(conn, autoplaylists.GENRE_RULES_STATE, json.dumps(body.model_dump()))
            enqueue_autoplaylists(conn)
    return body


def _sources_out(conn) -> SourcesOut:
    cfg = sources.load(conn)
    return SourcesOut(
        sources={n: SourceOut(on=s.on, weight=s.weight) for n, s in cfg.items()},
        artists_pending=similar_artists.count_pending(conn) if cfg["artists"].on else 0,
        artists_known=conn.execute(select(func.count(func.distinct(artist_similar.c.artist_id)))).scalar_one(),
        popularity_known_percent=track_popularity.known_percent(conn),
        popularity_pending=track_popularity.count_pending(conn) if cfg["artists"].on else 0,
        options=sources.options(conn),
    )


class RadioOptionsIn(BaseModel):
    smooth_tempo: bool | None = None


@admin.patch("/radio/options", response_model=SourcesOut, summary="Further station options (tempo)")
def admin_set_radio_options(
    body: RadioOptionsIn, _admin: User = Depends(require_admin), db: Database = Depends(get_db)
):
    with db.write() as conn:
        sources.save_options(conn, body.model_dump(exclude_none=True))
        return _sources_out(conn)


@admin.get("/radio/sources", response_model=SourcesOut, summary="What stations and mixes are made from")
def admin_sources(_admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.read() as conn:
        return _sources_out(conn)


@admin.patch(
    "/radio/sources",
    response_model=SourcesOut,
    summary="Switch sources on/off and weight them; at least one stays on",
)
def admin_set_sources(body: dict[str, SourceIn], _admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        _after, switched = sources.save(conn, {n: s.model_dump(exclude_none=True) for n, s in body.items()})
        if "artists" in switched and similar_artists.enabled(conn):
            similar_artists.enqueue(conn)
            track_popularity.enqueue(conn)
        if switched & {"sound", "features"}:
            enqueue_autoplaylists(conn)  # mixes over that space come or go
        return _sources_out(conn)


@admin.get("/analysis", response_model=AnalysisStatus, summary="Audio analysis progress")
def admin_analysis(
    _admin: User = Depends(require_admin), db: Database = Depends(get_db), settings: Settings = Depends(get_settings)
):
    with db.read() as conn:
        return {**analysis_stats(conn), "workers_default": max(1, settings.analysis_workers)}


@admin.post("/analysis/start", response_model=Ok, status_code=202, summary="Analyse pending tracks now")
def admin_analysis_start(_admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        enqueue_analysis(conn)
    return Ok()


@admin.post(
    "/similar-artists/refresh",
    response_model=Ok,
    status_code=202,
    summary="Ask ListenBrainz again for every artist (only while the source 'artists' is on)",
)
def admin_similar_artists_refresh(_admin: User = Depends(require_admin), db: Database = Depends(get_db)):
    with db.write() as conn:
        if not similar_artists.enabled(conn):
            raise Conflict("similar artists from ListenBrainz are switched off")
        similar_artists.refresh_all(conn)
    return Ok()


@admin.get("/analysis/failures", response_model=list[AnalysisFailure], summary="Tracks the analysis skipped")
def admin_analysis_failures(
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    _admin: User = Depends(require_admin),
    db: Database = Depends(get_db),
):
    with db.read() as conn:
        rows = conn.execute(
            select(
                track_features.c.track_id,
                track_features.c.error,
                (library_roots.c.path + "/" + tracks.c.rel_path).label("path"),
            )
            .join(tracks, tracks.c.id == track_features.c.track_id)
            .join(library_roots, library_roots.c.id == tracks.c.root_id)
            .where(track_features.c.status == "failed", tracks.c.missing_since.is_(None))
            .order_by(track_features.c.analyzed_at.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    return [AnalysisFailure(track_id=r.track_id, path=r.path, error=r.error) for r in rows]
