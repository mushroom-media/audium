"""Which tracks an app downloads by itself ("Automatische Downloads"): the server picks them,
the app loads what is in the list. That keeps the choice in one place for every app.

The list fills a space (`limit_bytes`) and never goes over it:
- about KNOWN_SHARE (70 %) is familiar: tracks of the mixes (the playlists from the library's
  sound and clusters) and of radios to the tracks played most, ordered by how much the user plays
  them,
- the rest (30 %) is to discover: this week's "Noch nie gehört" first, then other tracks the user
  never played,
- what the two cannot fill (little listening yet, a small library) is filled from the charts,
  the newest tracks and random ones from the library.
Someone who played very little (MIN_PLAYS) has no taste to follow: the familiar part stays empty
and the fallback fills it.

`exclude` holds the tracks the app has downloaded already; they never come back and others take
their place. No track is in the list twice. Nothing is stored: the user and the week seed every
choice, so asking again the same week with the same downloads gives the same list."""

import hashlib
from collections import Counter
from datetime import tzinfo

import numpy as np
from sqlalchemy import Connection, exists, select

from audium.analysis.similarity import VectorIndex, radio
from audium.db.pagination import fetch_ordered
from audium.db.schema import play_history, tracks
from audium.services import auto as auto_service
from audium.services import never_heard
from audium.services.library import track_item, track_select
from audium.services.users import User
from audium.util import now_ms

KNOWN_SHARE = 0.7
MIN_PLAYS = 20  # plays in the taste window below which there is no taste to follow
RADIO_SEEDS = 5  # radios to the tracks played most
RADIO_SIZE = 40
MIX_TRACKS = 150  # tracks looked at per mix
EXTRA = 400  # candidates per fallback source and for the extra "never played" tracks
SOURCES = ("known", "discover", "fallback")
_CHUNK = 500


def _draw(seed: str, item: object) -> float:
    """A random number in (0, 1] per item, the same for the same seed."""
    digest = hashlib.sha256(f"{seed}:{item}".encode()).digest()
    return (int.from_bytes(digest[:8], "big") + 1) / 2**64


def _salt(seed: str) -> int:
    return int.from_bytes(hashlib.sha256(seed.encode()).digest()[:4], "big") % 1_000_003


def _present():
    return tracks.c.missing_since.is_(None), tracks.c.size > 0


def _round_robin(lists: list[list[int]]) -> list[int]:
    """One from each list in turn, so no single mix or radio fills everything."""
    out: list[int] = []
    for i in range(max((len(x) for x in lists), default=0)):
        out.extend(x[i] for x in lists if i < len(x))
    return out


def _mix_pools(conn: Connection, user: User, recent: Counter[int], seed: str) -> list[list[int]]:
    """The tracks of every visible mix, the mixes the user plays most first."""
    total = sum(recent.values()) or 1
    mixes = [
        a
        for a in auto_service.list_auto(conn, user)
        if a.get("status", "published") == "published"
        and (a["key"].startswith("sound:") or a["generator"] in ("cluster", "listmix"))
    ]
    pools = []
    for mix in mixes:
        ids = auto_service.track_ids(conn, user, mix["id"])[:MIX_TRACKS]
        weight = 1 + 4 * sum(recent[t] for t in ids) / total
        ids.sort(key=lambda t: -_draw(f"{seed}:{mix['key']}", t))
        pools.append((_draw(seed, mix["key"]) ** (1 / weight), ids))
    return [ids for _, ids in sorted(pools, key=lambda p: -p[0]) if ids]


def _radio_pools(conn: Connection, user: User, index: VectorIndex, recent: Counter[int], seed: str) -> list[list[int]]:
    """A radio to each of the tracks played most (the seed track first)."""
    present = set(conn.execute(select(tracks.c.id).where(tracks.c.id.in_(list(recent)), *_present())).scalars())
    top = sorted((t for t in recent if t in present), key=lambda t: (-recent[t], t))[:RADIO_SEEDS]
    pools = []
    for track_id in top:
        rng = np.random.default_rng(_salt(f"{seed}:radio:{track_id}"))
        found = radio(conn, index, track_id, RADIO_SIZE, rng, user_id=user.id)
        pools.append([t for t, _ in found.picks])
    return pools


def _pseudo_random(conn: Connection, seed: str, *where) -> list[int]:
    """Present tracks in an order that looks random but is the same for the same seed."""
    salt = _salt(seed)
    return list(
        conn.execute(
            select(tracks.c.id)
            .where(*_present(), *where)
            .order_by(((tracks.c.id * 7919 + salt) % 1_000_003), tracks.c.id)
            .limit(EXTRA)
        ).scalars()
    )


def _never_played(conn: Connection, user: User, now: int, tz: tzinfo | None, seed: str) -> list[int]:
    """This week's "Noch nie gehört", then other tracks the user never played."""
    week = [t["id"] for t in never_heard.weekly(conn, user, now, tz)["tracks"]]
    unplayed = ~exists().where(play_history.c.track_id == tracks.c.id, play_history.c.user_id == user.id)
    return week + [t for t in _pseudo_random(conn, f"{seed}:new", unplayed) if t not in week]


def _charts(conn: Connection, user: User) -> list[int]:
    lists = [
        auto_service.track_ids(conn, user, a["id"])[:MIX_TRACKS]
        for a in auto_service.list_auto(conn, user)
        if a["generator"] == "chart" and a.get("status", "published") == "published"
    ]
    return _round_robin(lists)


def _newest(conn: Connection) -> list[int]:
    return list(
        conn.execute(
            select(tracks.c.id).where(*_present()).order_by(tracks.c.added_at.desc(), tracks.c.id).limit(EXTRA)
        ).scalars()
    )


def _sizes(conn: Connection, ids: list[int]) -> dict[int, int]:
    out: dict[int, int] = {}
    for i in range(0, len(ids), _CHUNK):
        chunk = ids[i : i + _CHUNK]
        out.update(conn.execute(select(tracks.c.id, tracks.c.size).where(tracks.c.id.in_(chunk))).all())
    return out


def _take(candidates: list[int], sizes: dict[int, int], budget: int, seen: set[int]) -> list[int]:
    """Candidates in order until `budget` bytes are used. A track that does not fit is left out and
    smaller ones after it still go in; `seen` (the app's downloads and what was taken) never repeat."""
    out = []
    for track_id in candidates:
        size = sizes.get(track_id)
        if track_id in seen or not size or size > budget:
            continue
        seen.add(track_id)
        budget -= size
        out.append(track_id)
    return out


def _merge(parts: dict[str, list[int]]) -> list[tuple[int, str]]:
    """The three parts mixed in their shares, so a download that stops early still has the same
    mixture."""
    keyed = []
    for n, src in enumerate(SOURCES):
        for i, track_id in enumerate(parts[src]):
            keyed.append(((i + 0.5) / len(parts[src]), n, i, track_id, src))
    return [(t, src) for _, _, _, t, src in sorted(keyed)]


def suggest(
    conn: Connection,
    user: User,
    limit_bytes: int,
    exclude: set[int] | frozenset[int] = frozenset(),
    index: VectorIndex | None = None,
    now: int | None = None,
    tz: tzinfo | None = None,
) -> dict:
    """{limit_bytes, total_bytes, little_taste, tracks: [track + size + source]}; `source` is
    known | discover | fallback."""
    now = now or now_ms()
    seed = f"auto-downloads:{user.id}:{never_heard.week_start(now, tz)}"
    recent, _played = never_heard._taste(conn, user, now + 1)
    little_taste = sum(recent.values()) < MIN_PLAYS

    known: list[int] = []
    if not little_taste:
        pools = _mix_pools(conn, user, recent, seed) + (_radio_pools(conn, user, index, recent, seed) if index else [])
        known = _round_robin(pools)
    discover = _never_played(conn, user, now, tz, seed)
    fallback = _round_robin([_charts(conn, user), _newest(conn), _pseudo_random(conn, f"{seed}:fill")])

    sizes = _sizes(conn, list({*known, *discover, *fallback}))
    seen = set(exclude)
    known_budget = int(limit_bytes * KNOWN_SHARE)
    parts = {"known": _take(known, sizes, known_budget, seen)}
    parts["discover"] = _take(discover, sizes, limit_bytes - known_budget, seen)
    used = sum(sizes[t] for ids in parts.values() for t in ids)
    parts["fallback"] = _take(fallback, sizes, limit_bytes - used, seen)

    order = _merge(parts)
    rows = {
        r.id: r
        for r in fetch_ordered(conn, track_select().add_columns(tracks.c.size), tracks.c.id, [t for t, _ in order])
    }
    items = [{**track_item(rows[t]), "size": rows[t].size, "source": src} for t, src in order if t in rows]
    return {
        "limit_bytes": limit_bytes,
        "total_bytes": sum(i["size"] for i in items),
        "little_taste": little_taste,
        "tracks": items,
    }
