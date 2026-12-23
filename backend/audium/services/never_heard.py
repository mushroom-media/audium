""" "Noch nie gehört": every user's weekly playlist of tracks from the library they have never
played, around one theme: a genre, a sound mix (only after the audio analysis made some) or
artists like one they play a lot (only while similar artists come from ListenBrainz).

Nothing is stored. The user and the week (from Monday WEEK_STARTS_HOUR o'clock, server time)
seed the choice, and only plays before the week began count, both for "never played" and for
the taste. So the playlist stays the same all week, also while you play it, and a new one is
there on Monday morning without a scheduled job.

Themes close to your taste are more likely: the share of your plays in the theme itself and in
its broad genre (the "neighbourhood": Krautrock when you play a lot of Rock). Every theme keeps a
chance, and the theme of the week before does not come again right away.

A genre or mix theme draws from the playlist's own tracks, which are at most
autoplaylists.MAX_ITEMS (300) of a big genre: who has played those has that genre less often
(or not at all) as a theme, though more of it is unheard. That keeps the request cheap and the
admin's exclusions in force."""

import hashlib
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, time, timedelta, tzinfo

from sqlalchemy import Connection, func, select

from audium.db.pagination import fetch_ordered
from audium.db.schema import (
    artist_similar,
    artists,
    auto_playlist_items,
    not_audiobook,
    play_history,
    track_not_audiobook,
    tracks,
)
from audium.i18n import tr, user_language
from audium.services import auto as auto_service
from audium.services import similar_artists
from audium.services.discover import DAY_MS, family_lookup, family_plays
from audium.services.library import artist_select, track_item, track_select
from audium.services.users import User
from audium.util import now_ms

WEEK_STARTS_HOUR = 4  # Monday early in the morning
SIZE = 30
MIN_TRACKS = 15  # a theme needs at least this many tracks you have never played
PER_ARTIST = 3  # at most this many tracks by one artist, while others are there
TASTE_DAYS = 90  # the plays that make your taste
TASTE_WEIGHT = 4.0  # a theme with all your plays is this much more likely than one with none
TOP_ARTISTS = 5  # "Ähnlich wie ..." themes: your most played artists
SIMILAR_PER_ARTIST = 20


@dataclass
class Theme:
    key: str  # the playlist's key ("genre:jazz", "sound:ambient") or "like:<artist id>"
    kind: str  # genre | sound | similar
    name: str  # in the user's language
    cover: str | None
    weight: float = 1.0
    pool: list[tuple[int, int]] = field(default_factory=list)  # (track id, artist id), never played


def week_start(now: int, tz: tzinfo | None = None) -> int:
    """The start of the week `now` (ms) is in: Monday WEEK_STARTS_HOUR o'clock, in `tz` (default:
    the server's time zone, TZ)."""
    local = datetime.fromtimestamp(now / 1000, tz)
    day = (local - timedelta(hours=WEEK_STARTS_HOUR)).date()
    monday = datetime.combine(day - timedelta(days=day.weekday()), time(WEEK_STARTS_HOUR), tzinfo=tz)
    return int(monday.timestamp() * 1000)  # a naive datetime counts as local time here


def _taste(conn: Connection, user: User, start: int) -> tuple[Counter[int], set[int]]:
    """(plays per track over the TASTE_DAYS before `start`, every track played before `start`)."""
    played = set(
        conn.execute(
            select(play_history.c.track_id)
            .where(
                play_history.c.user_id == user.id,
                play_history.c.played_at < start,
                track_not_audiobook(play_history.c.track_id),
            )
            .distinct()
        ).scalars()
    )
    recent = Counter(
        dict(
            conn.execute(
                select(play_history.c.track_id, func.count())
                .where(
                    play_history.c.user_id == user.id,
                    play_history.c.played_at >= start - TASTE_DAYS * DAY_MS,
                    play_history.c.played_at < start,
                    track_not_audiobook(play_history.c.track_id),
                )
                .group_by(play_history.c.track_id)
            ).all()
        )
    )
    return recent, played


def _playlist_themes(conn: Connection, user: User, start: int, recent: Counter[int], played: set[int]) -> list[Theme]:
    """Genre playlists and sound mixes the user can see, with the tracks in them never played."""
    family_of = family_lookup(conn)
    total = sum(recent.values()) or 1
    fam_plays = family_plays(conn, user, start - TASTE_DAYS * DAY_MS, start)
    fam_total = sum(fam_plays.values()) or 1
    mix = tr(user_language(conn, user.id), "Mix: {traits}", traits="")

    by_id: dict[int, tuple[Theme, str | None]] = {}
    for a in auto_service.list_auto(conn, user):
        if a.get("status", "published") != "published":
            continue
        if a["key"].startswith(("family:", "genre:")):
            kind, name = "genre", a["name"]
        elif a["key"].startswith("sound:") or a["generator"] == "cluster":
            kind, name = "sound", a["name"].removeprefix(mix)
        else:
            continue
        by_id[a["id"]] = (Theme(a["key"], kind, name, a["cover"]), family_of(a["key"]))
    if not by_id:
        return []

    members: dict[int, list[tuple[int, int]]] = {}
    for auto_id, track_id, artist_id in conn.execute(
        select(auto_playlist_items.c.auto_playlist_id, tracks.c.id, tracks.c.artist_id)
        .join(tracks, tracks.c.id == auto_playlist_items.c.track_id)
        .where(
            auto_playlist_items.c.auto_playlist_id.in_(list(by_id)), tracks.c.missing_since.is_(None), not_audiobook()
        )
    ):
        members.setdefault(auto_id, []).append((track_id, artist_id))

    out = []
    for auto_id, (theme, family) in by_id.items():
        items = members.get(auto_id, [])
        own = sum(recent[t] for t, _ in items) / total
        near = fam_plays[family] / fam_total if family else own
        theme.weight = 1 + TASTE_WEIGHT * (own + near) / 2
        theme.pool = [(t, a) for t, a in items if t not in played]
        out.append(theme)
    return out


def _similar_themes(conn: Connection, user: User, recent: Counter[int], played: set[int]) -> list[Theme]:
    """ "Ähnlich wie <artist>" for the artists you play most, from ListenBrainz's similar artists."""
    if not recent or not similar_artists.enabled(conn):
        return []
    by_artist: Counter[int] = Counter()
    for track_id, artist_id in conn.execute(
        select(tracks.c.id, tracks.c.artist_id).where(tracks.c.id.in_(list(recent)))
    ):
        by_artist[artist_id] += recent[track_id]
    total = sum(by_artist.values()) or 1
    top = [a for a, _ in by_artist.most_common(TOP_ARTISTS)]
    rows = {r.id: r for r in fetch_ordered(conn, artist_select(), artists.c.id, top)}
    lang = user_language(conn, user.id)
    out = []
    for artist_id in top:
        if not (artist := rows.get(artist_id)):
            continue
        similar = list(
            conn.execute(
                select(artist_similar.c.similar_id)
                .where(artist_similar.c.artist_id == artist_id, artist_similar.c.similar_id != artist_id)
                .order_by(artist_similar.c.score.desc(), artist_similar.c.similar_id)
                .limit(SIMILAR_PER_ARTIST)
            ).scalars()
        )
        if not similar:
            continue
        pool = [
            (t, a)
            for t, a in conn.execute(
                select(tracks.c.id, tracks.c.artist_id).where(
                    tracks.c.artist_id.in_(similar), tracks.c.missing_since.is_(None), not_audiobook()
                )
            )
            if t not in played
        ]
        out.append(
            Theme(
                f"like:{artist_id}",
                "similar",
                tr(lang, "Ähnlich wie {name}", name=artist.name),
                artist.cover or artist.fallback_cover,
                1 + TASTE_WEIGHT * by_artist[artist_id] / total,
                pool,
            )
        )
    return out


def _draw(seed: str, item: object) -> float:
    """A random number in (0, 1] for each item, the same for the same seed whatever else there
    is: a scan in the week that adds or removes tracks or themes changes the pick only where it
    has to (a seeded shuffle of the whole pool would give another one)."""
    digest = hashlib.sha256(f"{seed}:{item}".encode()).digest()
    return (int.from_bytes(digest[:8], "big") + 1) / 2**64


def _pick(themes: list[Theme], seed: str, avoid: str | None = None) -> Theme | None:
    """A theme drawn by weight: the largest draw ** (1 / weight) (Efraimidis and Spirakis)."""
    choices = [t for t in themes if t.key != avoid] or themes
    if not choices:
        return None
    return max(choices, key=lambda t: (_draw(seed, t.key) ** (1 / t.weight), t.key))


def _tracks(pool: list[tuple[int, int]], seed: str) -> list[int]:
    """SIZE tracks from the pool in a random order, at most PER_ARTIST by one artist (more only
    when there are not enough others)."""
    pool = sorted(set(pool), key=lambda p: _draw(seed, p[0]))
    picked, spare, per_artist = [], [], Counter()
    for track_id, artist_id in pool:
        if per_artist[artist_id] < PER_ARTIST:
            per_artist[artist_id] += 1
            picked.append(track_id)
        else:
            spare.append(track_id)
        if len(picked) == SIZE:
            break
    return (picked + spare)[:SIZE]


def weekly(conn: Connection, user: User, now: int | None = None, tz: tzinfo | None = None) -> dict:
    """This week's playlist: {theme, name, description, cover, week_start, next_at, tracks}; theme
    null (and no tracks) while no theme has MIN_TRACKS tracks the user never played."""
    now = now or now_ms()
    start = week_start(now, tz)
    next_at = week_start(start + 8 * DAY_MS, tz)
    lang = user_language(conn, user.id)
    recent, played = _taste(conn, user, start)
    themes = _playlist_themes(conn, user, start, recent, played) + _similar_themes(conn, user, recent, played)
    themes.sort(key=lambda t: t.key)
    # A whole playlist where there is one; a shorter one only when no theme has enough.
    themes = [t for t in themes if len(t.pool) >= SIZE] or [t for t in themes if len(t.pool) >= MIN_TRACKS]

    # Last week's theme as it would be picked now (the library may have changed since).
    last = _pick(themes, f"never-heard:{user.id}:{week_start(start - DAY_MS, tz)}")
    theme = _pick(themes, f"never-heard:{user.id}:{start}", avoid=last.key if last else None)
    out = {
        "theme": None,
        "name": tr(lang, "Noch nie gehört"),
        # Short: the name says "never heard" and the theme, the page says "every Monday".
        "description": tr(lang, "Aus deiner Bibliothek, bisher nie gespielt."),
        "cover": None,
        "week_start": start,
        "next_at": next_at,
        "tracks": [],
    }
    if theme is None:
        return out
    ids = _tracks(theme.pool, f"never-heard:{user.id}:{start}:{theme.key}")
    out["theme"] = {"key": theme.key, "kind": theme.kind, "name": theme.name}
    out["name"] = tr(lang, "Noch nie gehört: {theme}", theme=theme.name)
    out["cover"] = theme.cover
    out["tracks"] = [track_item(r) for r in fetch_ordered(conn, track_select(), tracks.c.id, ids)]
    return out
