from typing import Literal

from pydantic import BaseModel, Field


class ReplayGain(BaseModel):
    track_gain: float | None
    track_peak: float | None
    album_gain: float | None
    album_peak: float | None


class ArtistRef(BaseModel):
    id: int
    name: str


class TrackOut(BaseModel):
    id: int
    title: str
    artist: str = Field(description="All artists as one text")
    artist_id: int = Field(description="The first main artist")
    artists: list[ArtistRef] = Field(description="Main artists first, then guests")
    album: str
    album_id: int
    track_no: int | None
    disc_no: int | None
    year: int | None
    duration_ms: int
    codec: str | None
    bitrate: int | None
    cover: str | None = Field(description="Cover hash, see GET /covers/{hash}/{size}")
    replaygain: ReplayGain | None = Field(None, description="From the tags; null when the file has none")


class TrackDetail(TrackOut):
    path: str = Field(description="Path relative to the library folder")
    root_id: int
    size: int
    container: str | None
    sample_rate: int | None
    bit_depth: int | None
    channels: int | None
    date: str | None
    genre: str | None
    mb_recording_id: str | None
    mb_track_id: str | None
    replaygain: ReplayGain
    tag_status: Literal["ok", "partial", "fallback", "error"]
    added_at: int


class AlbumOut(BaseModel):
    id: int
    title: str
    artist: str
    artist_id: int
    year: int | None
    track_count: int
    duration_ms: int
    compilation: bool
    added_at: int
    cover: str | None
    kind: Literal["music", "audiobook"] = Field("music", description="Music or audiobook (see services/audiobooks.py)")


class DiscOut(BaseModel):
    disc_no: int
    title: str | None = Field(description='From the disc\'s folder: "CD2 - Bonus" -> "Bonus"; null for "CD2"')


class AlbumDetail(AlbumOut):
    cover_color: str | None = Field(
        description='Main color of the cover ("#rrggbb"); null without a clear color or before the next scan'
    )
    custom_cover: bool = Field(
        False, description="An admin set the cover by hand (upload or online); removing it brings the scanned one back"
    )
    cover_source: Literal["online"] | None = Field(
        None, description="online: the cover was fetched from the Cover Art Archive by the scan"
    )
    tracks: list[TrackOut]
    discs: list[DiscOut] = Field(description="Only for albums with more than one disc")


class ArtistOut(BaseModel):
    id: int
    name: str
    album_count: int
    track_count: int
    cover: str | None = Field(description="As the user wants artists shown (own picture, maybe album cover)")
    fallback_cover: str | None = Field(
        None, description="Own picture, else the newest album cover, whatever the user chose: for radios"
    )


class ArtistGenreOut(BaseModel):
    name: str = Field(description="As MusicBrainz names it, in capitals")
    votes: int = Field(description="Votes at MusicBrainz")
    auto_id: int | None = Field(None, description="The genre's page (auto-playlist), if audium has one")


class ImageCreditOut(BaseModel):
    """Who made a picture from Wikimedia Commons and under which licence: it has to be shown with it."""

    author: str | None
    license: str = Field(description="Short name of the licence, e.g. CC BY-SA 4.0")
    license_url: str | None
    page_url: str | None = Field(description="The file on Wikimedia Commons")


class ArtistDetailOut(ArtistOut):
    image_credit: ImageCreditOut | None = Field(
        None, description="Set when the picture shown is one from Wikimedia Commons: its author and licence"
    )
    genres: list[ArtistGenreOut] = Field(
        default_factory=list, description="The most voted genres at MusicBrainz (only if asked for, see Schnittstellen)"
    )
    country: str | None = Field(
        None, description='Where the artist comes from, two capital letters ("DE"); null: not known'
    )
    country_source: Literal["musicbrainz", "listenbrainz", "manual"] | None = Field(
        None,
        description="musicbrainz or listenbrainz: fetched; manual: set by an admin (the fetch never overwrites it)",
    )


class ArtistInfoOut(BaseModel):
    """What the info dialog of an artist shows."""

    country: str | None
    country_source: Literal["musicbrainz", "listenbrainz", "manual"] | None
    genres: list[ArtistGenreOut] = Field(description="Up to ten, the most voted first")
    lookup: Literal["off", "waiting", "ok", "no_mbid", "error"] = Field(
        description="Why the country may be missing: off (the switch is off), waiting (not asked yet), "
        "ok (MusicBrainz names none), no_mbid (no sure match), error (the last request failed)"
    )
    has_mbid: bool = Field(description="The artist has a MusicBrainz id (from its tags or an earlier lookup)")


class ArtistCountryIn(BaseModel):
    country: str | None = Field(
        pattern=r"^[A-Za-z]{2}$", description="Two letters (ISO 3166-1); null takes the country set by hand back"
    )


class SearchOut(BaseModel):
    tracks: list[TrackOut]
    albums: list[AlbumOut]
    artists: list[ArtistOut]


class LetterOut(BaseModel):
    letter: str = Field(description='"A"-"Z", or "#" for digits, symbols and other scripts')
    offset: int = Field(description="Position of the first entry with this initial (use as offset)")


# --- admin ---------------------------------------------------------------------------------


class RootOut(BaseModel):
    id: int
    path: str
    enabled: bool
    status: Literal["new", "online", "offline"]
    status_message: str | None
    last_scan_at: int | None
    track_count: int
    exclude_count: int = 0
    kind: Literal["music", "audiobook"] = Field("music", description="Whether the folder holds music or audiobooks")


class RootCreate(BaseModel):
    path: str = Field(max_length=4096, description="Absolute path inside the music mount, e.g. /music/a")
    kind: Literal["music", "audiobook"] = Field("music", description="Audiobooks: every album in it is an audiobook")


class RootUpdate(BaseModel):
    enabled: bool | None = None
    kind: Literal["music", "audiobook"] | None = Field(None, description="Changes what the folder holds")


class ExcludeCreate(BaseModel):
    rel_path: str = Field(max_length=4096, description="Sub-folder relative to the library folder")


class ExcludeOut(BaseModel):
    id: int
    root_id: int
    rel_path: str


class BrowseFolder(BaseModel):
    name: str
    path: str
    root_id: int | None


class BrowseOut(BaseModel):
    path: str
    parent: str | None
    root_id: int | None
    folders: list[BrowseFolder]


class ScanRequest(BaseModel):
    root_ids: list[int] | None = Field(None, description="Default: all enabled folders")
    force: bool = Field(False, description="Re-read tags of unchanged files too")


class JobOut(BaseModel):
    id: int
    queue: str
    type: str
    status: Literal["queued", "running", "done", "failed", "cancelled"]
    progress: int
    total: int
    message: str | None
    result: dict | None
    error: str | None
    attempts: int
    cancel_requested: bool
    created_at: int
    started_at: int | None
    finished_at: int | None


class LibraryStats(BaseModel):
    tracks: int
    albums: int
    artists: int
    missing_tracks: int
    duration_ms: int
    tag_status: dict[str, int]


class GenreInfo(BaseModel):
    name: str
    detected: bool = Field(description="From the audio analysis, not the tags")
    weight: float


class StyleInfo(BaseModel):
    name: str
    parent: str
    prob: float


class AnalysisInfo(BaseModel):
    status: Literal["ok", "failed"]
    analyzed_at: int
    sound: bool = Field(description="Sound fingerprints were computed (Discogs-EffNet)")
    bpm: float | None
    key: str | None = Field(description='In German, e.g. "a-Moll"')
    loudness: float | None
    energy: float | None
    danceability: float | None
    brightness: float | None
    dynamics: float | None
    mood_happy: float | None
    mood_sad: float | None
    mood_aggressive: float | None
    mood_relaxed: float | None


class TrackInfo(BaseModel):
    track: TrackDetail
    genres: list[GenreInfo]
    styles: list[StyleInfo] = Field(description="Detected styles the model is fairly sure of, most likely first")
    styles_unclear: bool = Field(description="Styles were detected, but none clearly enough to show")
    analysis: AnalysisInfo | None
    plays: int = Field(description="How often the viewer played it")
    last_played: int | None
    favorite: bool
