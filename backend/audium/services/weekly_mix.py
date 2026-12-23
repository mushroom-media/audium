"""Mix der Woche: every week a playlist of SIZE tracks that fit a user's taste, a few they know,
most of them tracks they rarely or never played.

It comes from the user's own plays and favourites and the library; nothing leaves the server, no
internet is needed. The playlist has kind "weekly_mix" and the user as owner. It is replaced
each week, from Monday WEEK_STARTS_HOUR o'clock (the week of services/never_heard.py): the tracks,
name and description change, the playlist stays the same. app_state remembers per user and week
that it was made, so a Mix the user deleted stays away until next Monday.

One style per mix keeps it harmonious: a broad genre the user plays (drawn by how much they play
it, not the one of the week before) and, where the audio analysis has measured the tempo of the
tracks, the tempo band the user hears most in that genre. Without audio analysis (arm64) it is the
genre alone. The name says the style.

Known: favourites and tracks played KNOWN_PLAYS times or more. Rare: played RARE_PLAYS times or
less, never played ones first; artists the user plays are likelier. Plays from the running week
do not count, so the same week gives the same mix.
"""

import json
from collections import Counter
from dataclasses import dataclass
from datetime import tzinfo

from sqlalchemy import Connection, and_, func, select

from audium.analysis import genres as genre_norm
from audium.db.engine import Database
from audium.db.schema import albums, favorites, genres, play_history, track_features, track_genres, tracks, users
from audium.db.state import get_state, set_state
from audium.i18n import tr, user_language
from audium.logging import get_logger
from audium.services import playlists as playlist_service
from audium.services import users as user_service
from audium.services.never_heard import _draw, week_start
from audium.util import now_ms

log = get_logger(__name__)

SIZE = 30
KNOWN = 6  # of SIZE (a fifth)
MIN_TRACKS = 15  # fewer than this and there is no mix this week
KNOWN_PLAYS = 3
RARE_PLAYS = 1
PER_ARTIST = 3  # at most this many tracks by one artist, while others are there
TOP_GENRES = 3  # the genres the user plays most are tried first
FAV_WEIGHT = 3.0  # a favourite counts like this many plays
FAV_ARTIST_WEIGHT = 5.0
ONCE_WEIGHT = 0.4  # a track played once is less likely than one never played
ARTIST_BOOST = 3.0
# Tempo bands in BPM: (key, lower bound, text)
TEMPOS = (("slow", 0.0, "ruhiges Tempo"), ("medium", 100.0, "mittleres Tempo"), ("fast", 125.0, "schnelles Tempo"))


@dataclass
class Mix:
    genre: str
    tempo: str | None  # the text of the band (German), or None
    track_ids: list[int]


def _band(bpm: float) -> int:
    return max(i for i, (_, low, _) in enumerate(TEMPOS) if bpm >= low)


def _key(seed: str, item: object, weight: float) -> float:
    """Weighted draw (Efraimidis and Spirakis): the biggest key wins. Same seed, same order."""
    return _draw(seed, item) ** (1 / max(weight, 1e-6))


def _genre_taste(conn: Connection, user_id: int, start: int) -> Counter[str]:
    """Broad genre -> how much the user likes it (plays before `start`, favourite tracks count more)."""
    taste: Counter[str] = Counter()
    played = (
        select(genres.c.name, func.count())
        .select_from(
            play_history.join(tracks, tracks.c.id == play_history.c.track_id)
            .join(albums, albums.c.id == tracks.c.album_id)
            .join(track_genres, track_genres.c.track_id == play_history.c.track_id)
            .join(genres, genres.c.id == track_genres.c.genre_id)
        )
        .where(play_history.c.user_id == user_id, play_history.c.played_at < start, albums.c.kind == "music")
        .group_by(genres.c.name)
    )
    faved = (
        select(genres.c.name, func.count())
        .select_from(
            favorites.join(
                track_genres,
                and_(favorites.c.item_type == "track", track_genres.c.track_id == favorites.c.item_id),
            )
            .join(tracks, tracks.c.id == favorites.c.item_id)
            .join(albums, albums.c.id == tracks.c.album_id)
            .join(genres, genres.c.id == track_genres.c.genre_id)
        )
        .where(favorites.c.user_id == user_id, albums.c.kind == "music")
        .group_by(genres.c.name)
    )
    for query, weight in ((played, 1.0), (faved, FAV_WEIGHT)):
        for name, n in conn.execute(query):
            if family := genre_norm.family(name):
                taste[family] += n * weight
    return taste


def _artist_taste(conn: Connection, user_id: int, start: int) -> dict[int, float]:
    """Artist -> 0..1, how much the user likes it relative to the most liked one."""
    weight: Counter[int] = Counter()
    for artist_id, n in conn.execute(
        select(tracks.c.artist_id, func.count())
        .select_from(
            play_history.join(tracks, tracks.c.id == play_history.c.track_id).join(
                albums, albums.c.id == tracks.c.album_id
            )
        )
        .where(play_history.c.user_id == user_id, play_history.c.played_at < start, albums.c.kind == "music")
        .group_by(tracks.c.artist_id)
    ):
        weight[artist_id] += n
    for artist_id, n in conn.execute(
        select(tracks.c.artist_id, func.count())
        .select_from(
            favorites.join(tracks, and_(favorites.c.item_type == "track", tracks.c.id == favorites.c.item_id)).join(
                albums, albums.c.id == tracks.c.album_id
            )
        )
        .where(favorites.c.user_id == user_id, albums.c.kind == "music")
        .group_by(tracks.c.artist_id)
    ):
        weight[artist_id] += n * FAV_WEIGHT
    for (artist_id,) in conn.execute(
        select(favorites.c.item_id).where(favorites.c.user_id == user_id, favorites.c.item_type == "artist")
    ):
        weight[artist_id] += FAV_ARTIST_WEIGHT
    top = max(weight.values(), default=0.0)
    return {a: w / top for a, w in weight.items()} if top else {}


def family_ids(conn: Connection) -> dict[str, list[int]]:
    """Broad genre -> the ids of the genres that belong to it; made once per run."""
    out: dict[str, list[int]] = {}
    for r in conn.execute(select(genres.c.id, genres.c.name)):
        if family := genre_norm.family(r.name):
            out.setdefault(family, []).append(r.id)
    return out


def _pool(conn: Connection, ids: list[int]) -> dict[int, tuple[int, float | None]]:
    """track -> (artist, bpm or None): the library's music tracks of these genres."""
    if not ids:
        return {}
    rows = conn.execute(
        select(tracks.c.id, tracks.c.artist_id, track_features.c.bpm)
        .select_from(
            tracks.join(track_genres, track_genres.c.track_id == tracks.c.id)
            .join(albums, albums.c.id == tracks.c.album_id)
            .outerjoin(track_features, and_(track_features.c.track_id == tracks.c.id, track_features.c.status == "ok"))
        )
        .where(track_genres.c.genre_id.in_(ids), tracks.c.missing_since.is_(None), albums.c.kind == "music")
        .distinct()
    )
    return {r.id: (r.artist_id, r.bpm) for r in rows}


def _take(order: list[int], n: int, artist_of: dict[int, int], per_artist: Counter[int]) -> list[int]:
    """The first `n` of `order`, at most PER_ARTIST by one artist (more only if nothing else is left)."""
    picked, spare = [], []
    for t in order:
        if len(picked) == n:
            break
        if per_artist[artist_of[t]] < PER_ARTIST:
            per_artist[artist_of[t]] += 1
            picked.append(t)
        else:
            spare.append(t)
    return picked + spare[: n - len(picked)]


def _choose(
    pool: dict[int, tuple[int, float | None]],
    plays: Counter[int],
    faved: set[int],
    artists: dict[int, float],
    seed: str,
) -> list[int]:
    """SIZE tracks of the pool: KNOWN known ones, the rest rare, in a drawn order."""
    artist_of = {t: a for t, (a, _) in pool.items()}
    known_weight = {t: plays[t] + FAV_WEIGHT * (t in faved) for t in pool if t in faved or plays[t] >= KNOWN_PLAYS}
    rare_weight = {
        t: (1 + ARTIST_BOOST * artists.get(artist_of[t], 0.0)) * (ONCE_WEIGHT if plays[t] else 1.0)
        for t in pool
        if t not in faved and plays[t] <= RARE_PLAYS
    }
    known = sorted(known_weight, key=lambda t: (-_key(f"{seed}:known", t, known_weight[t]), t))
    rare = sorted(rare_weight, key=lambda t: (-_key(f"{seed}:rare", t, rare_weight[t]), t))
    per_artist: Counter[int] = Counter()
    # Rare ones are the point, so they fill what the known ones leave: with few known tracks the
    # rare ones take their places, and with few rare ones the known ones do.
    picked_known = _take(known, min(KNOWN, len(known)), artist_of, per_artist)
    picked_rare = _take(rare, SIZE - len(picked_known), artist_of, per_artist)
    if len(picked_known) + len(picked_rare) < SIZE:
        rest = [t for t in known if t not in picked_known]
        picked_known += _take(rest, SIZE - len(picked_known) - len(picked_rare), artist_of, per_artist)
    picked = picked_known + picked_rare
    return sorted(picked, key=lambda t: (_draw(f"{seed}:order", t), t))


def _tempo_band(
    pool: dict[int, tuple[int, float | None]], plays: Counter[int], faved: set[int]
) -> tuple[int, dict[int, tuple[int, float | None]]] | None:
    """The tempo band the user hears most in this genre and the pool's tracks in it, when the audio
    analysis has measured enough of them to fill a mix; None otherwise."""
    liked = Counter[int]()
    sizes = Counter[int]()
    for t, (_, bpm) in pool.items():
        if bpm is None:
            continue
        sizes[_band(bpm)] += 1
        liked[_band(bpm)] += plays[t] + FAV_WEIGHT * (t in faved)
    for band, weight in liked.most_common():
        if weight > 0 and sizes[band] >= SIZE:
            return band, {t: v for t, v in pool.items() if v[1] is not None and _band(v[1]) == band}
    return None


def build(
    conn: Connection, user_id: int, start: int, avoid: str | None = None, families: dict[str, list[int]] | None = None
) -> Mix | None:
    """The mix of the week that starts at `start`, or None while the user has no taste yet (no plays,
    no favourites) or no genre they like has MIN_TRACKS tracks. `avoid`: last week's genre, not again
    right away."""
    families = families if families is not None else family_ids(conn)
    taste = _genre_taste(conn, user_id, start)
    if not taste:
        return None
    ranked = [g for g, _ in taste.most_common()]
    first = ranked[:TOP_GENRES]
    choices = [g for g in first if g != avoid] or first
    order = sorted(choices, key=lambda g: (-_key(f"weekly-mix:{user_id}:{start}", g, taste[g]), g))
    order += [g for g in ranked if g not in order]

    plays = Counter(
        dict(
            conn.execute(
                select(play_history.c.track_id, func.count())
                .where(play_history.c.user_id == user_id, play_history.c.played_at < start)
                .group_by(play_history.c.track_id)
            ).all()
        )
    )
    faved = set(
        conn.execute(
            select(favorites.c.item_id).where(favorites.c.user_id == user_id, favorites.c.item_type == "track")
        ).scalars()
    )
    artists = _artist_taste(conn, user_id, start)

    best: tuple[str, dict[int, tuple[int, float | None]]] | None = None
    for genre in order:
        pool = _pool(conn, families.get(genre, []))
        if len(pool) >= SIZE:
            best = (genre, pool)
            break
        if len(pool) >= MIN_TRACKS and (best is None or len(pool) > len(best[1])):
            best = (genre, pool)
    if best is None:
        return None
    genre, pool = best
    tempo = None
    if banded := _tempo_band(pool, plays, faved):
        tempo, pool = TEMPOS[banded[0]][2], banded[1]
    ids = _choose(pool, plays, faved, artists, f"weekly-mix:{user_id}:{start}:{genre}")
    return Mix(genre, tempo, ids) if len(ids) >= MIN_TRACKS else None


def _update_one(db: Database, user_id: int, start: int, families: dict[str, list[int]]) -> bool:
    """One user's mix for the week; True if a playlist was made or refilled."""
    key = f"weekly_mix.{user_id}"
    with db.read() as conn:
        user = user_service.get_user(conn, user_id)
        state = json.loads(get_state(conn, key) or "null")
        # The id of a deleted user can be given to a new one: the note then is not about this account.
        if state and state["user"] != user.created_at:
            state = None
        if state and state["week"] == start:
            return False
        mix = build(conn, user_id, start, state["genre"] if state else None, families)
        lang = user_language(conn, user_id)
    with db.write() as conn:
        if mix is not None:
            style = tr(lang, "{genre}, {tempo}", genre=mix.genre, tempo=tr(lang, mix.tempo)) if mix.tempo else mix.genre
            playlist_service.save_weekly_mix(
                conn,
                user,
                tr(lang, "Mix der Woche: {style}", style=style),
                tr(
                    lang,
                    "Jede Woche neu aus deinem Geschmack: {style}. "
                    "Ein paar bekannte Titel, die meisten selten oder nie gehört.",
                    style=style,
                ),
                mix.track_ids,
            )
        set_state(
            conn,
            key,
            json.dumps(
                {"user": user.created_at, "week": start, "genre": mix.genre if mix else state and state["genre"]}
            ),
        )
    return mix is not None


def update(db: Database, now: int | None = None, tz: tzinfo | None = None) -> dict:
    """Make the week's mixes that are missing; safe to run at any time, once per user and week.
    "failed": users whose mix could not be made; they are tried again by the next run."""
    start = week_start(now or now_ms(), tz)
    with db.read() as conn:
        user_ids = [r[0] for r in conn.execute(select(users.c.id).where(users.c.status == "active"))]
        families = family_ids(conn)
    made = failed = 0
    for user_id in user_ids:
        try:
            made += _update_one(db, user_id, start, families)
        except Exception:  # one user's failure must not leave the others without
            log.exception("weekly_mix.failed", user_id=user_id)
            failed += 1
    if made:
        log.info("weekly_mix.updated", made=made)
    return {"made": made, "failed": failed}
