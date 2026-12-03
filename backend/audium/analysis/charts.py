"""Playlists from published lists (charts, award winners, "best of" lists), matched against the
library. Entries the library does not have stay in the playlist, greyed out at their place.

Each list is a JSON file in LISTS_DIR (audium/data/lists/, shipped with the image, so nothing is
fetched at run time):

    {"id": "grammy-record-of-the-year",            # the playlist key becomes "chart:<id>"
     "name": "Grammy: Aufnahme des Jahres", "name_en": "Grammy: Record of the Year",
     "description": "...", "description_en": "...",
     "source": "Wikidata", "license": "CC0 1.0", "url": "https://www.wikidata.org/...",
     "min_found": 15,                               # optional, see min_found()
     "entries": [{"artist": "...", "title": "...", "mbid": "<recording mbid>", "note": "1985"}]}

The order of the entries is the order of the playlist. A track matches by its MusicBrainz
recording id (from the tags) or else by artist and title, with additions like "(Remastered)",
"- Live" and "feat. ..." ignored. A playlist exists only while the library has at least
min_found() of its entries; then it is published at once, like the genre playlists.
"""

import json
import math
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import Connection, select

from audium.db.schema import tracks
from audium.logging import get_logger

log = get_logger(__name__)

LISTS_DIR = Path(__file__).resolve().parent.parent / "data" / "lists"
MIN_FOUND = 10  # never fewer, however short the list
MIN_SHARE = 0.2  # and at least this share of a long list

_BRACKETS = re.compile(r"\s*[(\[][^)\]]*[)\]]")
_SUFFIX = re.compile(r"\s+-\s+.*\b(remaster\w*|version|edit|(?:re)?mix|live|mono|stereo|single|demo|take)\b.*$")
_FEAT = re.compile(r"\s+(feat\.?|ft\.?|featuring)\s+.*$")
_SPLIT = re.compile(r"\s*(?:,|&|/|;|\+|\s+x\s+|\s+and\s+|\s+und\s+|\s+with\s+|\s+feat\.?\s+|\s+ft\.?\s+)\s*")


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


def _fold(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c)).lower().replace("&", " and ").strip()


def _alnum(s: str) -> str:
    s = re.sub(r"^the\s+", "", s)
    return re.sub(r"[\W_]+", "", s)


def norm_title(title: str) -> str:
    s = _fold(title)
    s = _BRACKETS.sub("", s)
    s = _SUFFIX.sub("", s)
    s = _FEAT.sub("", s)
    return _alnum(s) or _alnum(_fold(title))


def norm_artist(artist: str) -> tuple[str, str]:
    """(the whole credit, the first artist of it), both reduced to letters and digits."""
    s = _FEAT.sub("", _fold(artist).replace(" and ", " & "))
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
                )
            )
        except (OSError, ValueError, KeyError, TypeError) as e:
            log.warning("charts.list_broken", file=path.name, error=str(e))
    return out


class Library:
    """The present tracks, indexed for matching list entries (built once per generation)."""

    def __init__(self, conn: Connection) -> None:
        self.by_mbid: dict[str, int] = {}
        self.by_title: dict[str, list[tuple[int, str, str, str, int]]] = {}
        rows = conn.execute(
            select(tracks.c.id, tracks.c.title, tracks.c.artist_name, tracks.c.mb_recording_id, tracks.c.year)
            .where(tracks.c.missing_since.is_(None))
            .order_by(tracks.c.id)
        )
        for r in rows:
            if r.mb_recording_id:
                self.by_mbid.setdefault(r.mb_recording_id.lower(), r.id)
            whole, first = norm_artist(r.artist_name or "")
            self.by_title.setdefault(norm_title(r.title or ""), []).append(
                (r.id, whole, first, (r.title or "").strip().lower(), r.year or 0)
            )

    def find(self, artist: str, title: str, mbid: str | None = None, year: int | None = None) -> int | None:
        if mbid and (t := self.by_mbid.get(mbid.lower())):
            return t
        whole, first = norm_artist(artist)
        candidates = [c for c in self.by_title.get(norm_title(title), ()) if c[1] == whole or (first and c[2] == first)]
        if not candidates:
            return None
        exact = title.strip().lower()

        # The plain version first (same title as in the list), then the year closest to the
        # list's (the original rather than a later compilation), then the oldest.
        def score(c):
            return (c[3] != exact, abs(c[4] - year) if year and c[4] else 9999, c[4] or 9999, c[0])

        return min(candidates, key=score)[0]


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


def specs(conn: Connection, directory: Path | None = None) -> list[dict]:
    lists = load(directory)
    if not lists:
        return []
    library = Library(conn)
    out = []
    for chart in lists:
        found, missing = match(library, chart)
        if len(found) < chart.min_found:
            continue
        out.append(
            {
                "key": f"chart:{chart.id}",
                "generator": "chart",
                "name": chart.name,
                "name_en": chart.name_en,
                "description": chart.description,
                "description_en": chart.description_en,
                "items": [(t, note) for _pos, t, note in found],
                "positions": {t: pos for pos, t, _note in found},
                "missing": [(pos, e["artist"], e["title"], e.get("note")) for pos, e in missing],
                "list_size": len(chart.entries),
                "size": len(found),  # the whole list, also beyond autoplaylists.MAX_ITEMS
                "status": "published",
            }
        )
    return out
