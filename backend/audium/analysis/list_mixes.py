"""The mood playlists with a mix in them: the curated lists plus tracks of the library that sound like them.

A curated list is a list in data/lists with "show_missing": false (the files are called mix-*.json
for historic reasons; in the app they are mood playlists, key "chart:<id>"). Its playlist holds
two kinds of tracks, which nothing in the list tells apart:
- the fixed ones: every track of the list the library has, in the list's order (charts.py);
- the additions: tracks of the library that are close to them, so the playlist fills up to about SIZE
  (at least MIN_ADDED), no fixed ratio. Charts and award lists (with gaps) and lists with a season get
  none: there the position or the occasion counts, not the sound.

The playlist is made once and does not change by itself (no rotating, no weekly new mix): the
additions of the last generation stay (previous_additions), and only a playlist with fewer than
MIN_ADDED of them looks for more. So without an audio analysis (arm64, switched off, not finished) the
playlist is just the fixed tracks, with a note in its description, and it fills up in the
generation that follows the analysis.

Starting points ("seeds") are the found list tracks, filled up with other tracks of the list's
artists when the library has few of the list (seeds_of).
Lists that wander (hip-hop with detours into trip-hop) are split into up to MAX_GROUPS groups by
k-means over the seeds' vectors, and every group looks for its own neighbours, so the additions do
not land in the middle between them. The neighbours come from radio's blend() (analysis/similarity.py):
the vector spaces, genre/year and similar artists as the admin switched them on, so without an
analysis genre, year and similar artists fill in. With fewer than MIN_SEEDS seeds, or too few close
tracks, there are none. A list with too few tracks for its own playlist still gets one when there
are enough additions.
"""

import zlib
from collections import Counter

import numpy as np
from sqlalchemy import Connection, select

from audium.analysis import charts
from audium.analysis.similarity import VectorIndex, blend
from audium.db.schema import auto_playlist_items, auto_playlists, tracks
from audium.i18n import tr

SIZE = 100  # a playlist is filled up to about this many tracks
MIN_SEEDS = 10
SEED_TARGET = 20  # the artists' other tracks fill the starting points up to this many
MIN_ADDED = 15  # fewer additions than this: none (and a note in the description)
PER_ARTIST_SEEDS = 10  # other tracks of a list artist that count as starting points
ARTIST_CAP = 5  # tracks per artist among the added ones (the fixed ones count)
ALBUM_CAP = 2  # tracks per album among the added ones
MAX_GROUPS = 3
GROUP_SEEDS = 12  # seeds with a vector per group: below 2 x this, one group
POOL = 200  # candidates per group
PICK_DEPTH = 2  # added tracks are drawn from the best PICK_DEPTH x as many candidates

NO_ADDITIONS = (
    "Ergänzungen aus deiner Bibliothek kommen dazu, sobald die Audioanalyse genug Titel erfasst hat. "
    "Ohne Audioanalyse bleibt es bei dieser Auswahl."
)


def curated(lists: list[charts.ChartList]) -> list[charts.ChartList]:
    # A list with a season gets none: the added tracks would not be of the season (pop songs among the
    # Christmas songs).
    return [c for c in lists if not c.show_missing and c.season is None]


def fill_up(conn: Connection, index_of, library: charts.Library, specs: list[dict], directory=None) -> list[dict]:
    """`specs` (charts.specs) with the additions in the curated lists' playlists. `index_of()` gives
    the vector index, called only when a playlist looks for additions."""
    lists = curated(charts.load(directory))
    out = list(specs)
    at = {s["key"]: i for i, s in enumerate(out)}
    index = None
    for chart in lists:
        key = f"chart:{chart.id}"
        rng = np.random.default_rng(zlib.crc32(key.encode()))
        found, missing = charts.match(library, chart)
        own = [t for _pos, t, _note in found]
        added = previous_additions(conn, key, set(own))
        if len(added) < MIN_ADDED:
            index = index or index_of()
            fresh = _fill(conn, index, library, chart, found, key, added, rng)
            if added or len(fresh) >= MIN_ADDED:
                added = added + fresh
        spec = out[at[key]] if key in at else None
        if spec is None:
            if len(added) < MIN_ADDED:
                continue
            spec = charts.spec_of(chart, found, missing)
            at[key] = len(out)
            out.append(spec)
        items = _spread(spec["items"], [(t, None) for t in added])
        # The same tracks as last time: the same order too (the playlist does not shuffle by itself).
        before = previous_additions(conn, key, set())
        if before and set(before) == {t for t, _ in items}:
            notes = dict(items)
            items = [(t, notes[t]) for t in before]
        spec["items"] = items
        spec["size"] = len(spec["items"])
        if not added:
            spec["description"] = " ".join(filter(None, [spec["description"], tr("de", NO_ADDITIONS)]))
            spec["description_en"] = " ".join(filter(None, [spec["description_en"], tr("en", NO_ADDITIONS)]))
    return out


def previous_additions(conn: Connection, key: str, fixed: set[int]) -> list[int]:
    """The tracks the playlist holds from its last generation that are not on the list: its additions."""
    rows = conn.execute(
        select(auto_playlist_items.c.track_id)
        .join(auto_playlists, auto_playlists.c.id == auto_playlist_items.c.auto_playlist_id)
        .where(auto_playlists.c.key == key)
        .order_by(auto_playlist_items.c.rank)
    ).scalars()
    return [t for t in rows if t not in fixed]


def seeds_of(
    library: charts.Library, chart: charts.ChartList, found: list, rng: np.random.Generator
) -> tuple[list[int], list[int]]:
    """(found list tracks in list order, other tracks of the list's artists). The artists' tracks
    only fill up to SEED_TARGET, one per artist in turn: whatever else an artist made may sound
    nothing like the list, and many of them pulled the additions to the middle of the library."""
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


def _fill(
    conn: Connection,
    index: VectorIndex,
    library: charts.Library,
    chart: charts.ChartList,
    found: list,
    key: str,
    kept: list[int],
    rng: np.random.Generator,
) -> list[int]:
    """New additions to the `kept` ones, up to SIZE tracks in the playlist (but at least MIN_ADDED
    additions); none when there are too few starting points."""
    from audium.analysis.autoplaylists import excluded_ids  # autoplaylists imports this module

    own, others = seeds_of(library, chart, found, rng)
    seeds = own + others
    if len(seeds) < MIN_SEEDS:
        return []
    # The artists' other tracks only point the way: added are the tracks close to all seeds.
    # (As candidates of their own they brought in whatever else the artists made.)
    skip = set(seeds) | set(kept) | excluded_ids(conn, key)
    pools = []
    for group in groups_of(conn, index, seeds):
        near = blend(conn, index, group, POOL)
        pools.append([t for t, _ in near.picks if t not in skip])
    candidates = list(dict.fromkeys(t for row in _round_robin(pools) for t in row))

    info = _info(conn, own + kept + candidates)
    # The fixed and the kept tracks count for the caps and the songs, so no song comes twice.
    present = [info[t] for t in own + kept if t in info]
    per_artist = Counter(artist for artist, _album, _song in present)
    songs = {song for _artist, _album, song in present}
    wanted = max(SIZE - len(own), MIN_ADDED) - len(kept)
    return _pick(candidates, wanted, info, per_artist, songs, rng)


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
    picks vary a little and stay close (radio samples from deeper: a station may wander,
    a list should not); the ones further down only fill up what the caps left open. No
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


def _spread(own: list, added: list) -> list:
    """The fixed tracks at evenly spaced places among the added ones, the first one first, so the
    additions are not all at the end where nobody scrolls to."""
    if not own:
        return added
    total = len(own) + len(added)
    at = {round(i * total / len(own)) for i in range(len(own))}
    own_it, added_it = iter(own), iter(added)
    return [next(own_it) if i in at else next(added_it) for i in range(total)]
