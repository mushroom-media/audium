"""Playlists from published lists (charts, award winners, "best of" lists), matched against the
library. Entries the library does not have stay in the playlist, greyed out at their place,
unless the list says "show_missing": false (curated mixes: only the tracks one has, numbered 1, 2, 3).

Each list is a JSON file in LISTS_DIR (audium/data/lists/, shipped with the image, so nothing is
fetched at run time):

    {"id": "grammy-record-of-the-year",            # the playlist key becomes "chart:<id>"
     "name": "Grammy: Aufnahme des Jahres", "name_en": "Grammy: Record of the Year",
     "description": "...", "description_en": "...",
     "source": "Wikidata", "license": "CC0 1.0", "url": "https://www.wikidata.org/...",
     "min_found": 15,                               # optional, see min_found()
     "season": {"from": "11-25", "to": "12-26"},    # optional, see Season
     "show_missing": false,                         # optional, default true: grey out what is missing
     "entries": [{"artist": "...", "title": "...", "mbid": "<recording mbid>", "note": "1985"}]}

The order of the entries is the order of the playlist. A track matches by its MusicBrainz
recording id (from the tags) or else by artist and title, with additions like "(Remastered)",
"- Live" and "feat. ..." ignored. A playlist exists only while the library has at least
min_found() of its entries; then it is published at once, like the genre playlists. A list with
a season is suggested on Discover only in that time of the year; search finds it all year.
"""

import json
import math
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from pathlib import Path

from sqlalchemy import Connection, select

from audium.db.schema import albums, not_audiobook, tracks
from audium.logging import get_logger

log = get_logger(__name__)

LISTS_DIR = Path(__file__).resolve().parent.parent / "data" / "lists"
MIN_FOUND = 10  # never fewer, however short the list
MIN_SHARE = 0.2  # and at least this share of a long list

_BRACKETS = re.compile(r"\s*[(\[][^)\]]*[)\]]")
_SUFFIX = re.compile(r"\s+-\s+.*\b(remaster\w*|version|edit|(?:re)?mix|live|mono|stereo|single|demo|take)\b.*$")
_FEAT = re.compile(r"\s+(feat\.?|ft\.?|featuring)\s+.*$")
_THE = re.compile(r"^the\s+")
_NOT_ALNUM = re.compile(r"[\W_]+")
_SPLIT = re.compile(r"\s*(?:,|&|/|;|\+|\s+x\s+|\s+and\s+|\s+und\s+|\s+with\s+|\s+feat\.?\s+|\s+ft\.?\s+)\s*")


@dataclass(frozen=True)
class Season:
    """A time of the year, both days included, as (month, day). It runs over New Year when it
    starts later in the year than it ends (12-20 to 01-06)."""

    start: tuple[int, int]
    end: tuple[int, int]

    def contains(self, day: date) -> bool:
        d = (day.month, day.day)
        if self.start <= self.end:
            return self.start <= d <= self.end
        return d >= self.start or d <= self.end

    def out(self) -> dict[str, str]:
        return {"from": f"{self.start[0]:02d}-{self.start[1]:02d}", "to": f"{self.end[0]:02d}-{self.end[1]:02d}"}


def _month_day(value: object) -> tuple[int, int]:
    """(12, 24) for "12-24"; ValueError for anything that is no day of the year."""
    m = re.fullmatch(r"(\d{2})-(\d{2})", str(value))
    if not m:
        raise ValueError(f"season: {value!r} is not MM-DD")
    month, day = int(m.group(1)), int(m.group(2))
    date(2024, month, day)  # a leap year, so 02-29 counts as a day; raises ValueError otherwise
    return month, day


def season_of(raw: dict) -> Season | None:
    """The list's "season": {"from": "MM-DD", "to": "MM-DD"}, or None without one."""
    given = raw.get("season")
    if given is None:
        return None
    if not isinstance(given, dict):
        raise ValueError("season must be an object with from and to")
    return Season(_month_day(given["from"]), _month_day(given["to"]))


def today() -> date:
    """The server's day (in its time zone, TZ). Tests replace it."""
    return date.today()


@dataclass
class ChartList:
    id: str
    name: str
    name_en: str
    description: str | None
    description_en: str | None
    source: str
    license: str
    url: str | None
    entries: list[dict]
    min_found: int
    season: Season | None = None
    show_missing: bool = True  # False for curated mixes: only the tracks the library has


@lru_cache(maxsize=1)
def _combining() -> re.Pattern:
    """Matches one character that combines with the one before it (an accent). Much faster than asking
    for each character of each name of the library. No such character is beyond U+1FFFF."""
    marks = [i for i in range(0x20000) if unicodedata.combining(chr(i))]
    runs, start = [], marks[0]
    for before, mark in zip(marks, marks[1:], strict=False):
        if mark != before + 1:
            runs.append((start, before))
            start = mark
    runs.append((start, marks[-1]))
    return re.compile("[" + "".join(f"\\U{a:08x}-\\U{b:08x}" for a, b in runs) + "]")


def _fold(s: str) -> str:
    # Nothing to decompose in plain ASCII, the common case; this runs for every track of the library.
    if not s.isascii():
        s = _combining().sub("", unicodedata.normalize("NFKD", s))
    return s.lower().replace("&", " and ").strip()


def _alnum(s: str) -> str:
    return _NOT_ALNUM.sub("", _THE.sub("", s))


# Hints that a track is not the original recording, in its title or its album's.
_KINDS = {
    "live": re.compile(r"\b(live|unplugged|in concert|acoustic|akustik)\b"),
    "demo": re.compile(r"\b(demo|outtake|rehearsal)s?\b"),
    "remix": re.compile(r"\b(re-?mix\w*|mix|instrumental|karaoke)\b"),
    "edit": re.compile(r"\b(edit|version|mono)\b"),
    "remaster": re.compile(r"\b(remaster\w*|deluxe|anniversary)\b"),
    "compilation": re.compile(
        r"\b(greatest hits|best of|the best|very best|hits|collection|essential\w*|anthology"
        r"|number ones|gold|singles)\b"
    ),
}
_WORSE = ({"live", "demo", "remix"}, {"compilation"}, {"edit", "remaster"})


def _kinds(folded: str) -> set[str]:
    return {kind for kind, pattern in _KINDS.items() if pattern.search(folded)}


def _types(row) -> set[str]:
    """The MusicBrainz release types of a row's album ("album; live" -> {"album", "live"})."""
    return {t.strip() for t in (getattr(row, "release_type", None) or "").split(";") if t.strip()}


def _tagged_kinds(types: set[str]) -> frozenset[str]:
    """What the album's own tags say about it, in the words of _KINDS (live, remix; a compilation
    counts through the compilation flag)."""
    return frozenset(types & {"live", "remix", "demo"})


def _rank(kinds: set[str], compilation: bool) -> int:
    """0 for the original, more the further a version is from it."""
    if compilation:
        kinds = kinds | {"compilation"}
    for i, worse in enumerate(_WORSE):
        if kinds & worse:
            return len(_WORSE) - i
    return 0


def plain(s: str) -> str:
    """Only letters and digits, folded: what two spellings of the same name have in common."""
    return _alnum(_fold(s))


def norm_title(title: str) -> str:
    s = _fold(title)
    # The patterns need these characters; most titles have none, and this runs for the whole library.
    if "(" in s or "[" in s:
        s = _BRACKETS.sub("", s)
    if "-" in s:
        s = _SUFFIX.sub("", s)
    if "ft" in s or "feat" in s:
        s = _FEAT.sub("", s)
    return _alnum(s) or _alnum(_fold(title))


def norm_artist(artist: str) -> tuple[str, str]:
    """(the whole credit, the first artist of it), both reduced to letters and digits."""
    s = _fold(artist).replace(" and ", " & ")
    if "ft" in s or "feat" in s:
        s = _FEAT.sub("", s)
    first = _SPLIT.split(s, maxsplit=1)[0]
    return _alnum(s.replace("&", "and")), _alnum(first)


def min_found(chart: dict | ChartList, size: int) -> int:
    given = chart.get("min_found") if isinstance(chart, dict) else chart.min_found
    if isinstance(given, int) and given > 0:
        return min(given, size)
    return min(size, max(MIN_FOUND, math.ceil(MIN_SHARE * size)))


_cache: dict[Path, tuple[tuple, list[ChartList]]] = {}


def load(directory: Path | None = None) -> list[ChartList]:
    """The lists in `directory` (default LISTS_DIR), sorted by id; broken files are logged and left out.
    Read once and kept while the files stay the same (they ship with the image)."""
    directory = directory or LISTS_DIR
    paths = sorted(directory.glob("*.json")) if directory.is_dir() else []
    stamp = tuple((p.name, p.stat().st_mtime_ns, p.stat().st_size) for p in paths)
    cached = _cache.get(directory)
    if cached and cached[0] == stamp:
        return cached[1]
    out = _read(paths)
    _cache[directory] = (stamp, out)
    return out


def _read(paths: list[Path]) -> list[ChartList]:
    out = []
    for path in paths:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            entries = [
                {"artist": str(e["artist"]), "title": str(e["title"]), "mbid": e.get("mbid"), "note": e.get("note")}
                for e in raw["entries"]
                if e.get("artist") and e.get("title")
            ]
            out.append(
                ChartList(
                    id=str(raw["id"]),
                    name=raw["name"],
                    name_en=raw.get("name_en") or raw["name"],
                    description=raw.get("description"),
                    description_en=raw.get("description_en") or raw.get("description"),
                    source=raw.get("source", ""),
                    license=raw.get("license", ""),
                    url=raw.get("url"),
                    entries=entries,
                    min_found=min_found(raw, len(entries)),
                    season=season_of(raw),
                    show_missing=raw.get("show_missing", True) is not False,
                )
            )
        except (OSError, ValueError, KeyError, TypeError) as e:
            log.warning("charts.list_broken", file=path.name, error=str(e))
    return out


_seasons: dict[Path, dict[str, Season]] = {}


def seasons(directory: Path | None = None) -> dict[str, Season]:
    """The seasons by playlist key ("chart:<id>") of the lists that have one. Read once per
    process: the lists ship with the image and change only with it, and looking at all files on
    every request (as load() does) made Discover a hundred times slower. No database query."""
    directory = directory or LISTS_DIR
    if directory not in _seasons:
        _seasons[directory] = {f"chart:{c.id}": c.season for c in load(directory) if c.season}
    return _seasons[directory]


class Library:
    """The present tracks, indexed for matching list entries (built once per generation)."""

    def __init__(self, conn: Connection) -> None:
        self._index(
            conn.execute(
                select(
                    tracks.c.id,
                    tracks.c.title,
                    tracks.c.artist_name,
                    tracks.c.mb_recording_id,
                    tracks.c.year,
                    albums.c.title.label("album"),
                    albums.c.compilation,
                    albums.c.release_type,
                )
                .join(albums, albums.c.id == tracks.c.album_id)
                .where(tracks.c.missing_since.is_(None), not_audiobook())
                .order_by(tracks.c.id)
            )
        )

    @classmethod
    def of(cls, rows: Iterable) -> "Library":
        """A library of the given rows (id, title, artist_name, mb_recording_id, year, album, compilation
        and optionally release_type)."""
        library = cls.__new__(cls)
        library._index(rows)
        return library

    def _index(self, rows: Iterable) -> None:
        self.by_mbid: dict[str, int] = {}
        self.by_title: dict[str, list[tuple[int, str, str, str, int, str, bool, frozenset[str]]]] = {}
        self.by_artist: dict[str, list[int]] = {}  # first artist of the credit -> tracks
        for r in rows:
            if r.mb_recording_id:
                self.by_mbid.setdefault(r.mb_recording_id.lower(), r.id)
            whole, first = norm_artist(r.artist_name or "")
            if first:
                self.by_artist.setdefault(first, []).append(r.id)
            types = _types(r)
            self.by_title.setdefault(norm_title(r.title or ""), []).append(
                (
                    r.id,
                    whole,
                    first,
                    (r.title or "").strip().lower(),
                    r.year or 0,
                    _fold(f"{r.title or ''} / {r.album or ''}"),
                    bool(r.compilation) or "compilation" in types,
                    _tagged_kinds(types),
                )
            )

    def find(self, artist: str, title: str, mbid: str | None = None, year: int | None = None) -> int | None:
        if mbid and (t := self.by_mbid.get(mbid.lower())):
            return t
        whole, first = norm_artist(artist)
        candidates = [c for c in self.by_title.get(norm_title(title), ()) if c[1] == whole or (first and c[2] == first)]
        if not candidates:
            return None
        exact = title.strip().lower()
        named = _kinds(_fold(title))  # what the list itself says, e.g. a hit that was a live take

        # The original first (no live, remix or demo, not from a best-of, no remaster note), then
        # the plain version (same title as in the list), then the year closest to the list's,
        # then the oldest. A live take still beats a gap.
        def score(c):
            return (
                _rank((_kinds(c[5]) | c[7]) - named, c[6] and "compilation" not in named),
                c[3] != exact,
                abs(c[4] - year) if year and c[4] else 9999,
                c[4] or 9999,
                c[0],
            )

        return min(candidates, key=score)[0]

    def of_artist(self, artist: str) -> list[int]:
        """The tracks whose credit starts with the first artist of `artist` ("Jay-Z" also finds
        "JAY-Z feat. Beyoncé")."""
        _whole, first = norm_artist(artist)
        return self.by_artist.get(first, []) if first else []


def _year(note) -> int | None:
    m = re.search(r"\b(19|20)\d{2}\b", str(note or ""))
    return int(m.group(0)) if m else None


def match(library: Library, chart: ChartList) -> tuple[list[tuple[int, int, str | None]], list[tuple[int, dict]]]:
    """([(position, track id, note)], [(position, entry)]): found and missing entries in list order.
    A track that two entries match counts for the first one only."""
    found, missing, used = [], [], set()
    for pos, e in enumerate(chart.entries):
        t = library.find(e["artist"], e["title"], e.get("mbid"), _year(e.get("note")))
        if t is not None and t not in used:
            used.add(t)
            found.append((pos, t, e.get("note")))
        elif t is None:
            missing.append((pos, e))
    return found, missing


def spec_of(chart: ChartList, found: list, missing: list) -> dict:
    """The playlist spec (autoplaylists._store) of a list and what the library has of it."""
    return {
        "key": f"chart:{chart.id}",
        "generator": "chart",
        "name": chart.name,
        "name_en": chart.name_en,
        "description": chart.description,
        "description_en": chart.description_en,
        "items": [(t, note) for _pos, t, note in found],
        # A curated list lists only what the library has, numbered without gaps (rank = place in items).
        "positions": {t: pos for pos, t, _note in found} if chart.show_missing else {},
        "missing": [(pos, e["artist"], e["title"], e.get("note")) for pos, e in missing] if chart.show_missing else [],
        "list_size": len(chart.entries) if chart.show_missing else None,
        "size": len(found),  # the whole list, also beyond autoplaylists.MAX_ITEMS
        "status": "published",
    }


def specs(conn: Connection, directory: Path | None = None, library: Library | None = None) -> list[dict]:
    lists = load(directory)
    if not lists:
        return []
    library = library or Library(conn)
    out = []
    for chart in lists:
        found, missing = match(library, chart)
        if len(found) < chart.min_found:
            continue
        out.append(spec_of(chart, found, missing))
    return out
