"""Server-wide settings (Einstellungen > Server, admins only), stored in app_state.

Per-user preferences live in services/settings.py.
"""

from sqlalchemy import Connection

from audium.db.state import get_state, set_state
from audium.errors import BadRequest

MAX_ANALYSIS_WORKERS = 16
_HOURS = tuple(f"{h:02d}" for h in range(24))


def _default_first(default: str, values: tuple[str, ...]) -> tuple[str, ...]:
    return (default, *(v for v in values if v != default))


# key -> allowed values; the first one is the default
OPTIONS: dict[str, tuple[str, ...]] = {
    # Language of the web UI for users who leave theirs at "server", and of texts audium writes
    # for clients without a user language (Subsonic apps). Chosen in the first-run dialog;
    # installations from before it existed stay German.
    "language": ("de", "en"),
    # Artists without their own picture (artist.jpg) show the cover of their newest album. The
    # default for users who leave it at "server" (see services/view_prefs.py).
    "artist_album_covers": ("on", "off"),
    # Without an artist.jpg, a folder.jpg in the artist folder (Artist/folder.jpg next to
    # Artist/Album/) is the artist's picture. Applied by the scan (scanner/scan.py).
    "artist_folder_images": ("on", "off"),
    # Audio analysis (analysis/tasks.py): parallel processes, one CPU core each ("default":
    # AUDIUM_ANALYSIS_WORKERS), a pause switch, and an optional time window in server time (full
    # hours, from inclusive, until exclusive; it may span midnight).
    "analysis_workers": ("default", *(str(n) for n in range(1, MAX_ANALYSIS_WORKERS + 1))),
    "analysis_paused": ("off", "on"),
    "analysis_schedule": ("always", "window"),
    "analysis_from": _default_first("01", _HOURS),
    "analysis_until": _default_first("07", _HOURS),
    # Interfaces (Einstellungen > Schnittstellen). Incoming: the Subsonic API under /rest
    # (api/subsonic/routing.py) and the audium apps, which call /api with a bearer token
    # (api/deps.py). Outgoing: the analysis models from essentia.upf.edu (analysis/tasks.py).
    # The AUDIUM_* switches (subsonic_enabled, analysis_download_models) stay above these: off
    # there is off here. ListenBrainz is the radio source "artists" (analysis/sources.py).
    "subsonic_api": ("on", "off"),
    "app_access": ("on", "off"),
    "model_download": ("on", "off"),
    # Outgoing: what MusicBrainz knows about each artist, starting with its genres (services/artist_musicbrainz.py).
    # Off by default: it sends MusicBrainz ids (for artists without one: their name) to musicbrainz.org.
    "musicbrainz_artists": ("off", "on"),
    # Outgoing: the country of an artist from ListenBrainz, for the ones MusicBrainz names none for
    # (services/artist_country_lb.py). Off by default; its own switch, apart from MusicBrainz'. Only
    # MusicBrainz ids go out (from the tags or found by the MusicBrainz job), never a name.
    "listenbrainz_country": ("off", "on"),
    # Outgoing: the picture of an artist from Wikidata and Wikimedia Commons (services/artist_images.py). Off by
    # default; it works only together with "musicbrainz_artists" (who the artist is). Only ids and file names go out.
    # The "auto" switch lets it run for new artists by itself; otherwise an admin starts it by hand.
    "wikimedia_images": ("off", "on"),
    "wikimedia_images_auto": ("off", "on"),
    # Outgoing: covers for albums that have none, from MusicBrainz and the Cover Art Archive
    # (services/album_cover_scan.py). Off by default, apart from the other switches. Only album title, album
    # artist, number of tracks and MusicBrainz ids go out. "auto" lets it run for new albums by itself.
    "album_covers_online": ("off", "on"),
    "album_covers_online_auto": ("off", "on"),
}

_PREFIX = "settings."


def server_setting(conn: Connection, key: str) -> str:
    value = get_state(conn, _PREFIX + key)
    return value if value in OPTIONS[key] else OPTIONS[key][0]


def language_chosen(conn: Connection) -> str | None:
    """The server language if an admin picked one; None before that (the login page then follows
    the browser)."""
    value = get_state(conn, _PREFIX + "language")
    return value if value in OPTIONS["language"] else None


def get_server_settings(conn: Connection) -> dict:
    return {key: server_setting(conn, key) for key in OPTIONS}


def update_server_settings(conn: Connection, changes: dict) -> tuple[dict, set[str]]:
    """The settings after `changes`, and the keys whose value actually changed."""
    for key, value in changes.items():
        if key not in OPTIONS:
            raise BadRequest(f"unknown setting {key!r}")
        if value not in OPTIONS[key]:
            raise BadRequest(f"{key} must be one of {', '.join(OPTIONS[key])}")
    before = get_server_settings(conn)
    changed = {key for key, value in changes.items() if before[key] != value}
    for key in changed:
        set_state(conn, _PREFIX + key, changes[key])
    return {**before, **changes}, changed
