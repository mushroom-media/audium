"""Job handlers and the periodic scheduler of the scan worker."""

import time

from audium.analysis import charts, taste
from audium.auth import ratelimit
from audium.config import Settings
from audium.db.engine import Database
from audium.db.state import RESET_STATE, get_state, set_state
from audium.i18n import server_language, tr
from audium.jobs import queue as jobq
from audium.jobs.worker import JobContext
from audium.logging import get_logger
from audium.scanner.covers import CoverStore
from audium.scanner.scan import Scanner
from audium.services import (
    album_cover_scan,
    artist_country_lb,
    artist_images,
    artist_musicbrainz,
    library_stats,
    rewind,
    similar_artists,
    track_popularity,
    weekly_mix,
)
from audium.services import auth as auth_service
from audium.services import playlists as playlist_service
from audium.services import roots as root_service
from audium.services.never_heard import week_start
from audium.util import now_ms

log = get_logger(__name__)

SCAN_QUEUE = "scan"
_LAST_AUTO_SCAN = "scan.last_auto"
_LAST_MAINTENANCE = "maintenance.last_run"
_LAST_REWIND_DAY = "rewind.last_day"
_LAST_WEEKLY_MIX = "weekly_mix.last_week"
_TICK_S = 60.0
_DAY_MS = 86_400_000
_JOB_RETENTION_MS = 30 * _DAY_MS


def enqueue_scan(conn, root_ids: list[int] | None = None, force: bool = False) -> int:
    scope = f"roots:{','.join(map(str, sorted(root_ids)))}" if root_ids else "all"
    key = f"scan:{scope}:{int(force)}"
    return jobq.enqueue(
        conn, SCAN_QUEUE, "scan", {"root_ids": root_ids, "force": force}, dedupe_key=key, max_attempts=5
    )


def _countries_changed(conn) -> None:
    """The artists' countries are in (the end of a run of questions): the playlists "Musik aus
    <Land>" are made anew. Not after every batch: for a big library a run takes hours."""
    from audium.analysis.tasks import enqueue_autoplaylists

    enqueue_autoplaylists(conn)


def make_handlers(db: Database, settings: Settings):
    cover_store = CoverStore(settings.covers_dir)

    def scan(ctx: JobContext, payload: dict) -> dict:
        stats = Scanner(db, settings, cover_store, ctx).run(payload.get("root_ids"), bool(payload.get("force")))
        ctx.check()  # report a cancelled / interrupted scan as such
        library_stats.refresh(db)  # the admin page finds the totals ready
        if stats.added or stats.updated or stats.moved or stats.missing or stats.purged or stats.restored:
            # New or changed files: analyse them, then refresh the auto-playlists.
            from audium.analysis.tasks import enqueue_analysis, enqueue_autoplaylists

            with db.write() as conn:
                if settings.analysis_enabled:
                    enqueue_analysis(conn)
                enqueue_autoplaylists(conn)
        return stats.as_dict()

    def similar(ctx: JobContext, payload: dict) -> dict:
        # Small batches, each its own job, so a scan never waits long behind the requests.
        with db.read() as conn:
            if not similar_artists.enabled(conn):
                return {"artists": 0}
            lang = server_language(conn)
        ctx.progress(0, 1, tr(lang, "Ähnliche Künstler werden abgefragt"))
        stats = similar_artists.run_batch(db)
        if stats["left"]:
            with db.write() as conn:
                if similar_artists.enabled(conn):
                    similar_artists.enqueue(conn, delay_ms=1000)
        return stats

    def popularity(ctx: JobContext, payload: dict) -> dict:
        with db.read() as conn:
            if not track_popularity.enabled(conn):
                return {"tracks": 0}
            lang = server_language(conn)
        ctx.progress(0, 1, tr(lang, "Beliebtheit der Titel wird von ListenBrainz geholt"))
        stats = track_popularity.run_batch(db)
        if stats["left"]:
            with db.write() as conn:
                if track_popularity.enabled(conn):
                    # After a failed request (network, 429) wait long instead of asking on at once.
                    delay = stats["retry_after_s"] * 1000 or 1000
                    track_popularity.enqueue(conn, delay_ms=delay, follow_up=True)
        return stats

    def musicbrainz(ctx: JobContext, payload: dict) -> dict:
        with db.read() as conn:
            if not artist_musicbrainz.enabled(conn):
                return {"artists": 0}
            lang = server_language(conn)
        ctx.progress(0, 1, tr(lang, "Künstlerdaten werden von MusicBrainz geholt"))
        stats = artist_musicbrainz.run_batch(db)
        with db.write() as conn:
            if stats["left"]:
                if artist_musicbrainz.enabled(conn):
                    artist_musicbrainz.enqueue(conn, delay_ms=1000, follow_up=True)
            elif stats["artists"]:
                _countries_changed(conn)
        return stats

    def country_lb(ctx: JobContext, payload: dict) -> dict:
        with db.read() as conn:
            if not artist_country_lb.enabled(conn):
                return {"artists": 0}
            lang = server_language(conn)
        ctx.progress(0, 1, tr(lang, "Herkunftsländer werden von ListenBrainz geholt"))
        stats = artist_country_lb.run_batch(db)
        with db.write() as conn:
            if stats["left"]:
                if artist_country_lb.enabled(conn):
                    artist_country_lb.enqueue(conn, delay_ms=1000, follow_up=True)
            elif stats["artists"]:
                _countries_changed(conn)
        return stats

    def images(ctx: JobContext, payload: dict) -> dict:
        # One artist asked for on its page, or small batches of the run an admin started (or of the new artists)
        only = payload.get("only")
        with db.read() as conn:
            if not (artist_images.enabled(conn) if only is not None else artist_images.active(conn)):
                return {"artists": 0}
            lang = server_language(conn)
        ctx.progress(0, 1, tr(lang, "Künstlerbilder werden gesucht"))
        stats = artist_images.run_batch(db, cover_store, only=only)
        if only is None:
            with db.write() as conn:
                if not stats["left"]:
                    artist_images.stop(conn)  # the run is done; the scheduler goes on for new artists if automatic
                elif artist_images.active(conn):
                    artist_images.enqueue(conn, delay_ms=1000, follow_up=True)
        return stats

    def album_covers(ctx: JobContext, payload: dict) -> dict:
        only = payload.get("only")
        with db.read() as conn:
            if not (album_cover_scan.enabled(conn) if only is not None else album_cover_scan.active(conn)):
                return {"albums": 0}
            lang = server_language(conn)
        ctx.progress(0, 1, tr(lang, "Albumcover werden gesucht"))
        stats = album_cover_scan.run_batch(db, cover_store, only=only)
        if only is None:
            with db.write() as conn:
                if not stats["left"]:
                    album_cover_scan.stop(conn)  # done; the scheduler goes on for new albums if automatic
                elif album_cover_scan.active(conn):
                    album_cover_scan.enqueue(conn, delay_ms=1000, follow_up=True)
        return stats

    return {
        "scan": scan,
        similar_artists.JOB_TYPE: similar,
        track_popularity.JOB_TYPE: popularity,
        artist_musicbrainz.JOB_TYPE: musicbrainz,
        artist_country_lb.JOB_TYPE: country_lb,
        artist_images.JOB_TYPE: images,
        album_cover_scan.JOB_TYPE: album_covers,
    }


class ScanScheduler:
    """Runs when the scan worker is idle: first-start setup, periodic rescans, housekeeping."""

    def __init__(self, db: Database, settings: Settings) -> None:
        self.db = db
        self.settings = settings
        self._started = False
        self._held = False
        self._last_tick = 0.0
        self._reset_at: str | None = None

    def __call__(self) -> None:
        if not self._started:
            with self.db.read() as conn:
                self._reset_at = get_state(conn, RESET_STATE)
                if auth_service.setup_holds_scan(conn, self.settings):
                    self._held = True
                    return
            self._on_start()
            self._started = True
        mono = time.monotonic()
        if mono - self._last_tick < _TICK_S:
            return
        self._last_tick = mono
        with self.db.read() as conn:
            if get_state(conn, RESET_STATE) != self._reset_at:
                # Reset to factory settings: as after a first start, wait for the dialog.
                self._started = self._held = False
                return
        self._periodic()

    def _on_start(self) -> None:
        with self.db.write() as conn:
            added = root_service.discover_initial_roots(conn, self.settings)
            if added:
                log.info("library.roots_discovered", roots=added)
            # After the first-run dialog there is nothing to catch up on: it started the scan itself.
            scan = (self.settings.scan_on_start and not self._held) or added
            if scan:
                enqueue_scan(conn)
            if scan or self._held:
                set_state(conn, _LAST_AUTO_SCAN, str(now_ms()))

    def _periodic(self) -> None:
        now = now_ms()
        with self.db.write() as conn:
            interval = self.settings.scan_interval_minutes * 60_000
            if interval > 0:
                last = int(get_state(conn, _LAST_AUTO_SCAN) or 0)
                if now - last >= interval and not jobq.has_active(conn, SCAN_QUEUE, "scan"):
                    enqueue_scan(conn)
                    set_state(conn, _LAST_AUTO_SCAN, str(now))
            if (
                similar_artists.enabled(conn)
                and not jobq.has_active(conn, SCAN_QUEUE, similar_artists.JOB_TYPE)
                and similar_artists.pending(conn, 1)
            ):
                similar_artists.enqueue(conn)  # new artists, or answers due for a refresh
            if (
                track_popularity.enabled(conn)
                and not jobq.has_active(conn, SCAN_QUEUE, track_popularity.JOB_TYPE)
                and track_popularity.pending(conn, 1)
            ):
                track_popularity.enqueue(conn)  # new tracks, or answers due for a refresh
            if (
                artist_musicbrainz.enabled(conn)
                and not jobq.has_active(conn, SCAN_QUEUE, artist_musicbrainz.JOB_TYPE)
                and artist_musicbrainz.pending(conn, 1)
            ):
                artist_musicbrainz.enqueue(conn)  # new artists, answers due for a refresh, new fields
            if (
                artist_country_lb.enabled(conn)
                and not jobq.has_active(conn, SCAN_QUEUE, artist_country_lb.JOB_TYPE)
                and artist_country_lb.pending(conn, 1)
            ):
                artist_country_lb.enqueue(conn)  # new artists, or ones MusicBrainz found an id for
            if (
                artist_images.active(conn)
                and not jobq.has_active(conn, SCAN_QUEUE, artist_images.JOB_TYPE)
                and artist_images.pending(conn, 1)
            ):
                artist_images.enqueue(conn)  # new artists, "none" asked again after six months
            if (
                album_cover_scan.active(conn)
                and not jobq.has_active(conn, SCAN_QUEUE, album_cover_scan.JOB_TYPE)
                and album_cover_scan.pending(conn, 1)
            ):
                album_cover_scan.enqueue(conn)  # new albums, "none" asked again after six months
            last_maintenance = int(get_state(conn, _LAST_MAINTENANCE) or 0)
            if now - last_maintenance >= _DAY_MS:
                auth_service.prune_sessions(conn)
                ratelimit.prune(conn, now, self.settings.login_window_minutes * 60_000)
                jobq.prune_finished(conn, _JOB_RETENTION_MS)
                playlist_service.prune_events(conn)
                taste.prune_skips(conn)
                set_state(conn, _LAST_MAINTENANCE, str(now))
        self._rewinds()
        self._weekly_mixes()

    def _weekly_mixes(self) -> None:
        """Once a week, from Monday early in the morning: every user's Mix der Woche (services/weekly_mix.py)."""
        start = str(week_start(now_ms()))
        with self.db.read() as conn:
            if get_state(conn, _LAST_WEEKLY_MIX) == start:
                return
        stats = weekly_mix.update(self.db)
        if stats["failed"]:
            return  # looked at again next tick: users who got theirs are skipped, the others tried anew
        with self.db.write() as conn:
            set_state(conn, _LAST_WEEKLY_MIX, start)

    def _rewinds(self) -> None:
        """Once a day, soon after midnight: the Rewind playlists (services/rewind.py)."""
        today = charts.today()
        with self.db.read() as conn:
            if get_state(conn, _LAST_REWIND_DAY) == today.isoformat():
                return
        rewind.update(self.db, CoverStore(self.settings.covers_dir), today)
        with self.db.write() as conn:
            set_state(conn, _LAST_REWIND_DAY, today.isoformat())
