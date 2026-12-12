"""Mixes from the curated lists: "Oldschool Hip-Hop Mix" next to the playlist "Oldschool Hip-Hop".

A curated list is a list in data/lists with "show_missing": false (the files are called mix-*.json
for historic reasons; in the app they are fixed playlists, key "chart:<id>", and stay as they
are). From each one comes a mix (key "listmix:<id>", generator "listmix"): about half of it the
list's tracks the library has, the other half tracks of the library close to them. Charts and
award lists (with gaps) get no mix.

Starting points ("seeds") are the found list tracks, filled up with other tracks of the list's
artists when the library has few of the list (seeds_of).
Lists that wander (hip-hop with detours into trip-hop) are split into up to MAX_GROUPS groups by
k-means over the seeds' vectors, and every group looks for its own neighbours, so the mix does not
land in the middle between them. The neighbours come from radio's blend() (analysis/similarity.py):
the vector spaces, genre/year and similar artists as the admin switched them on, so without an
analysis (arm64) genre, year and similar artists fill in. With fewer than MIN_SEEDS seeds, or too
few close tracks, there is no mix. A mix also exists when the list itself has too few tracks for
its playlist; it then holds more similar tracks.

Picks are random within the week (the seed is the ISO week), so the mix changes once a week and
stays the same between regenerations in that week; tasks.AnalysisScheduler starts a regeneration
when a new week begins.
"""

import zlib
from collections import Counter
from datetime import date

import numpy as np
from sqlalchemy import Connection, select

from audium.analysis import charts
from audium.analysis.similarity import VectorIndex, blend
from audium.db.schema import tracks
from audium.i18n import tr

PREFIX = "listmix:"
GENERATOR = "listmix"
SIZE = 100
OWN_SHARE = 0.5  # of a mix: the list's own tracks (at most)
MIN_SEEDS = 10
SEED_TARGET = 20  # the artists' other tracks fill the starting points up to this many
MIN_ADDED = 15  # fewer close tracks than this: no mix
PER_ARTIST_SEEDS = 10  # other tracks of a list artist that count as starting points
ARTIST_CAP = 5  # tracks per artist in a mix
ALBUM_CAP = 2  # tracks per album among the added ones
MAX_GROUPS = 3
GROUP_SEEDS = 12  # seeds with a vector per group: below 2 x this, one group
POOL = 200  # candidates per group
PICK_DEPTH = 2  # added tracks are drawn from the best PICK_DEPTH x as many candidates


def week_of(day: date) -> str:
    year, week, _ = day.isocalendar()
    return f"{year}-W{week:02d}"


def curated(lists: list[charts.ChartList]) -> list[charts.ChartList]:
    # A list with a season gets none: the added tracks would not be of the season (pop songs among the
    # Christmas songs), and a mix has no season, so Discover would suggest it all year.
    return [c for c in lists if not c.show_missing and c.season is None]


def specs(
    conn: Connection,
    index: VectorIndex,
    library: charts.Library | None = None,
    directory=None,
    day: date | None = None,
) -> list[dict]:
    lists = curated(charts.load(directory))
    if not lists:
        return []
    library = library or charts.Library(conn)
    week = week_of(day or charts.today())
    out = []
    for chart in lists:
        key = f"{PREFIX}{chart.id}"
        rng = np.random.default_rng(zlib.crc32(f"{key}:{week}".encode()))
        items = mix(conn, index, library, chart, rng)
        if items is None:
            continue
        description = "Titel aus „{name}“ und ähnliche aus deiner Bibliothek. Jede Woche neu."
        out.append(
            {
                "key": key,
                "generator": GENERATOR,
                "name": tr("de", "{name} Mix", name=chart.name),
                "name_en": tr("en", "{name} Mix", name=chart.name_en),
                "description": tr("de", description, name=chart.name),
                "description_en": tr("en", description, name=chart.name_en),
                "items": [(t, None) for t in items],
                "size": SIZE,
                "status": "published",
            }
        )
    return out


def seeds_of(library: charts.Library, chart: charts.ChartList, rng: np.random.Generator) -> tuple[list[int], list[int]]:
    """(found list tracks in list order, other tracks of the list's artists). The artists' tracks
    only fill up to SEED_TARGET, one per artist in turn: whatever else an artist made may sound
    nothing like the list, and many of them pulled the mix to the middle of the library."""
    found, _missing = charts.match(library, chart)
    own = [t for _pos, t, _note in found]
    taken = set(own)
    theirs = []
    for artist in dict.fromkeys(e["artist"] for e in chart.entries):
        tracks_ = [t for t in library.of_artist(artist) if t not in taken]
        theirs.append([int(t) for t in rng.permutation(tracks_)[:PER_ARTIST_SEEDS]] if tracks_ else [])
    others: list[int] = []
    wanted = SEED_TARGET - len(own)
    for turn in range(PER_ARTIST_SEEDS):
        for row in theirs:
            if len(others) >= wanted:
                return own, others
            if turn < len(row) and row[turn] not in taken:
                taken.add(row[turn])
                others.append(row[turn])
    return own, others


def groups_of(conn: Connection, index: VectorIndex, seeds: list[int]) -> list[list[int]]:
    """The seeds split by sound into up to MAX_GROUPS groups (one without vectors). Seeds without a
    vector go with the biggest group, where they still count for genre, year and artists."""
    from audium.analysis.autoplaylists import kmeans  # autoplaylists imports this module

    have, z = index.vectors_of(conn, seeds)
    k = min(MAX_GROUPS, len(have) // GROUP_SEEDS)
    if k < 2:
        return [seeds]
    _centroids, labels = kmeans(z, k, seed=3)
    groups = [[have[i] for i in np.flatnonzero(labels == j)] for j in range(k)]
    groups = sorted((g for g in groups if g), key=len, reverse=True)
    with_vector = set(have)
    groups[0] += [t for t in seeds if t not in with_vector]
    return groups


def mix(
    conn: Connection, index: VectorIndex, library: charts.Library, chart: charts.ChartList, rng: np.random.Generator
) -> list[int] | None:
    """The mix's tracks in playing order, or None when there is too little for one."""
    own, others = seeds_of(library, chart, rng)
    seeds = own + others
    if len(seeds) < MIN_SEEDS:
        return None
    # The artists' other tracks only point the way: added are the tracks close to all seeds.
    # (As candidates of their own they brought in whatever else the artists made.)
    seed_set = set(seeds)
    pools = []
    for group in groups_of(conn, index, seeds):
        found = blend(conn, index, group, POOL)
        pools.append([t for t, _ in found.picks if t not in seed_set])
    candidates = list(dict.fromkeys(t for row in _round_robin(pools) for t in row))

    info = _info(conn, own + candidates)
    picked_own = [int(t) for t in rng.permutation(own)[: int(SIZE * OWN_SHARE)]]
    per_artist: Counter = Counter()
    songs: set[tuple[str, str]] = set()
    kept_own = []
    for t in picked_own:
        artist, _album, song = info[t]
        if per_artist[artist] >= ARTIST_CAP:
            continue
        per_artist[artist] += 1
        songs.add(song)
        kept_own.append(t)
    added = _pick(candidates, SIZE - len(kept_own), info, per_artist, songs, rng)
    if len(added) < MIN_ADDED:
        return None
    return _spread(kept_own, added)


def _round_robin(pools: list[list[int]]):
    """One of each pool in turn, so every group of the list gets its share of the best places."""
    for i in range(max((len(p) for p in pools), default=0)):
        yield [p[i] for p in pools if i < len(p)]


def _info(conn: Connection, ids: list[int]) -> dict[int, tuple]:
    """track -> (artist, album, song): song is (first artist, title) reduced the way the lists
    match, so another version of the same song ("- Remastered", "(Live)") counts as the same."""
    out = {}
    for chunk in range(0, len(ids), 900):
        rows = conn.execute(
            select(tracks.c.id, tracks.c.artist_id, tracks.c.album_id, tracks.c.artist_name, tracks.c.title).where(
                tracks.c.id.in_(ids[chunk : chunk + 900])
            )
        )
        for r in rows:
            song = (charts.norm_artist(r.artist_name or "")[1], charts.norm_title(r.title or ""))
            out[r.id] = (r.artist_id, r.album_id, song)
    return out


def _pick(
    candidates: list[int],
    n: int,
    info: dict[int, tuple],
    per_artist: Counter,
    songs: set,
    rng: np.random.Generator,
) -> list[int]:
    """Up to n candidates (best first): rank-weighted sampling among the best PICK_DEPTH x n, so the
    mix varies from week to week and stays close (radio samples from deeper: a station may wander,
    a mix of a list should not); the ones further down only fill up what the caps left open. No
    song twice, at most ARTIST_CAP per artist, ALBUM_CAP per album."""
    candidates = [t for t in candidates if t in info]
    if not candidates or n <= 0:
        return []
    top = min(len(candidates), PICK_DEPTH * n)
    weights = 1.0 / (np.arange(top) + 8.0)
    order = [*rng.choice(top, size=top, replace=False, p=weights / weights.sum()), *range(top, len(candidates))]
    per_album: Counter = Counter()
    out = []
    for j in order:
        t = candidates[j]
        artist, album, song = info[t]
        if song in songs or per_artist[artist] >= ARTIST_CAP or per_album[album] >= ALBUM_CAP:
            continue
        songs.add(song)
        per_artist[artist] += 1
        per_album[album] += 1
        out.append(t)
        if len(out) >= n:
            break
    return out


def _spread(own: list[int], added: list[int]) -> list[int]:
    """The own tracks at evenly spaced places among the added ones, the first one first."""
    if not own:
        return added
    total = len(own) + len(added)
    at = {round(i * total / len(own)) for i in range(len(own))}
    own_it, added_it = iter(own), iter(added)
    return [next(own_it) if i in at else next(added_it) for i in range(total)]
