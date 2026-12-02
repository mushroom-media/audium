"""Build the list files for "Charts & Klassiker" (audium/data/lists/) from Wikipedia.

    docker compose -f docker-compose.dev.yml run --rm dev python -m audium.devtools.fetch_lists

Run by the developers, not by audium: the files ship with the image and audium fetches nothing at
run time. What is taken from the articles is facts only (which single was number one when, who won
an award), and each file names its source pages (Wikipedia, CC BY-SA 4.0).

The articles differ per language and chart, so the tables are read by their column headers
(song/single/title, artist/performer, year) instead of by fixed positions; rowspans are expanded.
A page that is missing or has no such table is skipped with a note. Existing files are
overwritten; files that a run no longer produces are left alone.
"""

import argparse
import json
import math
import re
import sys
import time
from dataclasses import dataclass, field
from html import unescape
from html.parser import HTMLParser
from pathlib import Path

from audium.analysis.charts import LISTS_DIR, norm_artist, norm_title

USER_AGENT = "audium-list-fetcher/0.1 (https://github.com/mushroom-media/audium)"
FIRST_YEAR, LAST_YEAR = 1950, 2026

# --- reading wiki tables ---------------------------------------------------------------------

_SKIP = {"sup", "style", "script", "small"}
_VOID = {"br", "img", "hr", "wbr", "meta", "link", "input"}


@dataclass(eq=False)  # compared by identity: a cell spanning rows is the same cell
class Cell:
    header: bool
    first: str = ""  # the text before the first line break (the title, without the authors below it)
    text: str = ""
    rowspan: int = 1
    colspan: int = 1
    broken: bool = False  # a line break was seen

    def add(self, data: str) -> None:
        self.text += data
        if not self.broken:
            self.first += data


@dataclass
class Row:
    style: str
    cells: list[Cell] = field(default_factory=list)


@dataclass
class Table:
    classes: str
    rows: list[Row] = field(default_factory=list)


class _TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[Table] = []
        self._open: list[Table] = []
        self._cell: Cell | None = None
        self._skip = 0  # depth inside <sup>, <small>, <style>, hidden spans

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in _VOID:
            if tag == "br" and self._cell:
                self._cell.broken = True
            return
        if self._skip or tag in _SKIP or "display:none" in (a.get("style") or "").replace(" ", ""):
            self._skip += 1
            return
        if tag == "table":
            self._open.append(Table(a.get("class") or ""))
        elif not self._open:
            return
        elif tag == "tr":
            self._open[-1].rows.append(Row(a.get("style") or a.get("bgcolor") or ""))
        elif tag in ("td", "th") and self._open[-1].rows:
            self._cell = Cell(tag == "th", rowspan=_int(a.get("rowspan")), colspan=_int(a.get("colspan")))
            self._open[-1].rows[-1].cells.append(self._cell)

    def handle_endtag(self, tag):
        if tag in _VOID:
            return
        if self._skip:
            self._skip -= 1
            return
        if tag == "table" and self._open:
            self.tables.append(self._open.pop())
            self._cell = None
        elif tag in ("td", "th"):
            self._cell = None

    def handle_data(self, data):
        if self._cell is not None and not self._skip:
            self._cell.add(data)


def _int(value) -> int:
    try:
        return max(1, min(int(str(value).strip().rstrip(";")), 500))
    except (TypeError, ValueError):
        return 1


def tables(html: str) -> list[Table]:
    p = _TableParser()
    p.feed(html)
    return [t for t in p.tables if "wikitable" in t.classes]


def grid(table: Table) -> list[tuple[Row, list[Cell | None]]]:
    """The rows with rowspans and colspans expanded: every row as wide as its table."""
    out, pending = [], {}  # column -> (cell, rows left)
    for row in table.rows:
        cells: list[Cell | None] = []
        col = 0
        queue = list(row.cells)
        while queue or col in pending:
            if col in pending:
                cell, left = pending[col]
                cells.append(cell)
                if left > 1:
                    pending[col] = (cell, left - 1)
                else:
                    del pending[col]
                col += 1
                continue
            cell = queue.pop(0)
            for _ in range(cell.colspan):
                cells.append(cell)
                if cell.rowspan > 1:
                    pending[col] = (cell, cell.rowspan - 1)
                col += 1
        out.append((row, cells))
    return out


def clean(s: str) -> str:
    s = unescape(s).replace("\xa0", " ")
    s = re.sub(r"\[[^\]]{0,12}\]", "", s)  # [1], [nb 1], [ja]
    s = re.sub(r"[†‡§¤*♦◊]+", "", s)
    s = " ".join(s.split())
    return s.strip(" ,;")


def clean_title(s: str) -> str:
    s = clean(s)
    s = s.split(' / "')[0].split('" / ')[0]  # double A-sides: the first one
    s = s.strip().strip("\"“”„«»'").strip()
    # a translation or the original script after the title: "Up & Down" (위아래)
    s = re.sub(r'"\s*\([^)]*\)\s*$', "", s).strip('"“”„«» ')
    s = re.sub(r"\s*\((?=[^)]*[^\x00-ɏ])[^)]*\)\s*$", "", s)
    return s


_TITLE_HEAD = re.compile(r"^(song|songs|single|singles|title|titel|record)(\(s\))?$")
_ARTIST_HEAD = re.compile(r"^(artist|artists|interpret|interpreten|performer|künstler)(\(s\)|\(en\))?$")
_YEAR_HEAD = re.compile(r"^(year|jahr)$")
_YEAR = re.compile(r"\b(19[5-9]\d|20[0-4]\d)\b")


def _head(cell: Cell | None) -> str:
    return re.sub(r"\s+", "", clean(cell.first).lower()) if cell else ""


def columns(table: Table) -> tuple[int, int, int | None, int] | None:
    """(title column, artist column, year column, index of the first data row), or None."""
    for i, (_row, cells) in enumerate(grid(table)[:3]):
        heads = [_head(c) for c in cells]
        title = next((j for j, h in enumerate(heads) if _TITLE_HEAD.match(h)), None)
        artist = next((j for j, h in enumerate(heads) if _ARTIST_HEAD.match(h)), None)
        if title is not None and artist is not None:
            year = next((j for j, h in enumerate(heads) if _YEAR_HEAD.match(h)), None)
            return title, artist, year, i + 1
    return None


@dataclass
class Entry:
    artist: str
    title: str
    year: int | None
    winner: bool  # the row is highlighted (award pages: the winner)


def entries(html: str, first_table_only: bool = True) -> list[Entry]:
    """The songs of the first table (or all tables) that has a title and an artist column."""
    out = []
    for table in tables(html):
        cols = columns(table)
        if cols is None:
            continue
        title_col, artist_col, year_col, start = cols
        year = None
        for row, cells in grid(table)[start:]:
            filled = [c for c in dict.fromkeys(cells) if c is not None]
            if len(filled) == 1:  # a section row inside the table: "1980"
                if m := _YEAR.search(clean(filled[0].text)):
                    year = int(m.group(0))
                continue
            if max(title_col, artist_col) >= len(cells) or cells[title_col] is None or cells[artist_col] is None:
                continue
            title = clean_title(cells[title_col].first)
            artist = clean(cells[artist_col].first)
            if not title or not artist or title.lower() in ("song", "single", "titel"):
                continue
            row_year = year
            year_cell = cells[year_col] if year_col is not None and year_col < len(cells) else None
            if year_cell and (m := _YEAR.search(clean(year_cell.text))):
                row_year = int(m.group(0))
            out.append(Entry(artist, title, row_year, "faeb86" in row.style.lower()))
        if out and first_table_only:
            break
    return out


_BULLET = re.compile(r"<li>\s*<b>(.*?)</b>\s*:\s*<i>(.*?)</i>", re.S)
_TAG = re.compile(r"<[^>]+>")


def bullet_entries(html: str) -> list[Entry]:
    """Older German pages (1959-1971) list the singles as "<b>Artist</b>: <i>Title</i>" in the
    left of two columns (singles, albums) instead of in a table."""
    cols = html.split('<td width="50%">')
    singles = cols[1] if len(cols) > 2 else html
    out = []
    for artist, title in _BULLET.findall(singles):
        artist, title = clean(_TAG.sub("", artist)), clean_title(_TAG.sub("", title)).split(" / ")[0].strip()
        if artist and title:
            out.append(Entry(artist, title, None, False))
    return out


# --- fetching --------------------------------------------------------------------------------


class Wiki:
    def __init__(self, delay: float = 0.3) -> None:
        import httpx  # a development dependency; audium itself never fetches lists

        self.http = httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=60, follow_redirects=True)
        self.delay = delay

    def _get(self, lang: str, **params):
        for attempt in range(4):
            r = self.http.get(f"https://{lang}.wikipedia.org/w/api.php", params={"format": "json", **params})
            if r.status_code in (429, 503):
                time.sleep(5 * (attempt + 1))
                continue
            r.raise_for_status()
            time.sleep(self.delay)
            return r.json()
        r.raise_for_status()

    def existing(self, lang: str, titles: list[str]) -> dict[str, str]:
        """{asked title: resolved title} of the pages that exist (redirects followed)."""
        out = {}
        for i in range(0, len(titles), 50):
            chunk = titles[i : i + 50]
            data = self._get(lang, action="query", titles="|".join(chunk), redirects=1, formatversion=2)
            q = data.get("query", {})
            moved = {}
            for key in ("normalized", "redirects"):
                for m in q.get(key, []):
                    moved[m["from"]] = m["to"]
            present = {p["title"] for p in q.get("pages", []) if not p.get("missing") and not p.get("invalid")}
            for t in chunk:
                resolved = t
                while resolved in moved:
                    resolved = moved[resolved]
                if resolved in present:
                    out[t] = resolved
        return out

    def html(self, lang: str, title: str) -> str:
        return self._get(lang, action="parse", page=title, prop="text", formatversion=2)["parse"]["text"]


def page_url(lang: str, title: str) -> str:
    return f"https://{lang}.wikipedia.org/wiki/{title.replace(' ', '_')}"


# --- the lists -------------------------------------------------------------------------------


@dataclass
class Country:
    code: str
    de: str  # "in Deutschland" style names are built from these
    en: str
    in_de: str  # "in Deutschland", "in den USA"
    in_en: str
    lang: str
    pages: list[tuple[str, int, int]]  # (title pattern with {year} or {decade}, first, last year)
    by_year: bool = False  # also one playlist per year


COUNTRIES = [
    Country(
        "de",
        "Deutschland",
        "Germany",
        "in Deutschland",
        "in Germany",
        "de",
        [("Liste der Nummer-eins-Hits in Deutschland ({year})", 1950, LAST_YEAR)],
        by_year=True,
    ),
    Country(
        "at",
        "Österreich",
        "Austria",
        "in Österreich",
        "in Austria",
        "de",
        [("Liste der Nummer-eins-Hits in Österreich ({year})", 1950, LAST_YEAR)],
    ),
    Country(
        "ch",
        "Schweiz",
        "Switzerland",
        "in der Schweiz",
        "in Switzerland",
        "de",
        [("Liste der Nummer-eins-Hits in der Schweiz ({year})", 1950, LAST_YEAR)],
    ),
    Country(
        "uk",
        "Großbritannien",
        "UK",
        "in Großbritannien",
        "in the UK",
        "en",
        [("List of UK Singles Chart number ones of the {decade}s", 1950, LAST_YEAR)],
    ),
    Country(
        "us",
        "USA",
        "US",
        "in den USA",
        "in the US",
        "en",
        [("List of Billboard Hot 100 number ones of {year}", 1958, LAST_YEAR)],
    ),
    Country(
        "ca",
        "Kanada",
        "Canada",
        "in Kanada",
        "in Canada",
        "en",
        [
            ("List of number-one singles of {year} (Canada)", 1950, 2006),
            ("List of Canadian Hot 100 number-one singles of {year}", 2007, LAST_YEAR),
        ],
    ),
    Country(
        "jp",
        "Japan",
        "Japan",
        "in Japan",
        "in Japan",
        "en",
        [("List of Oricon number-one singles of {year}", 1950, LAST_YEAR)],
    ),
    Country(
        "kr",
        "Südkorea",
        "South Korea",
        "in Südkorea",
        "in South Korea",
        "en",
        [
            ("List of Gaon Digital Chart number ones of {year}", 2010, 2021),
            ("List of Circle Digital Chart number ones of {year}", 2022, LAST_YEAR),
        ],
    ),
    Country(
        "it",
        "Italien",
        "Italy",
        "in Italien",
        "in Italy",
        "en",
        [("List of number-one hits of {year} (Italy)", 1950, LAST_YEAR)],
    ),
    Country(
        "fr",
        "Frankreich",
        "France",
        "in Frankreich",
        "in France",
        "en",
        [("List of number-one singles of {year} (France)", 1950, LAST_YEAR)],
    ),
    Country(
        "es",
        "Spanien",
        "Spain",
        "in Spanien",
        "in Spain",
        "en",
        [("List of number-one singles of {year} (Spain)", 1950, LAST_YEAR)],
    ),
]

AWARDS = [
    {
        "id": "grammy-record-of-the-year",
        "name": "Grammy: Aufnahme des Jahres",
        "name_en": "Grammy: Record of the Year",
        "description": "Jede Aufnahme, die den Grammy als „Record of the Year“ gewonnen hat. Quelle: Wikipedia.",
        "description_en": "Every winner of the Grammy Award for Record of the Year. Source: Wikipedia.",
        "page": "Grammy Award for Record of the Year",
        "winners_only": True,
    },
    {
        "id": "grammy-song-of-the-year",
        "name": "Grammy: Song des Jahres",
        "name_en": "Grammy: Song of the Year",
        "description": "Jeder Song, der den Grammy als „Song of the Year“ gewonnen hat. Quelle: Wikipedia.",
        "description_en": "Every winner of the Grammy Award for Song of the Year. Source: Wikipedia.",
        "page": "Grammy Award for Song of the Year",
        "winners_only": True,
    },
    {
        "id": "eurovision-winners",
        "name": "Eurovision: alle Siegertitel",
        "name_en": "Eurovision: every winning song",
        "description": "Die Gewinner des Eurovision Song Contest seit 1956. Quelle: Wikipedia.",
        "description_en": "The winners of the Eurovision Song Contest since 1956. Source: Wikipedia.",
        "page": "List of Eurovision Song Contest winners",
        "winners_only": False,
    },
]


def decade_label(decade: int, lang: str) -> str:
    if lang == "en":
        return f"{decade}s"
    # The 1900s keep their century like the 2000s: "00er" would mean either.
    return f"{decade % 100:02d}er" if decade < 2000 and decade % 100 else f"{decade}er"


def unique(items: list[tuple[Entry, int | None]]) -> list[dict]:
    """List entries in order, each song once (a single that was number one for weeks, or again later)."""
    out, seen = [], set()
    for e, year in items:
        whole, _first = norm_artist(e.artist)
        key = (whole, norm_title(e.title))
        if key in seen:
            continue
        seen.add(key)
        out.append({"artist": e.artist, "title": e.title, "mbid": None, "note": str(year) if year else None})
    return out


def year_min_found(size: int) -> int:
    """A year has few number ones: its playlist appears only when the library has nearly all of them."""
    return min(size, max(5, math.ceil(0.7 * size)))


def build_country(wiki: Wiki, c: Country, log) -> list[dict]:
    asked: list[tuple[str, int, bool]] = []  # (title, year or decade, a page per decade)
    for pattern, first, last in c.pages:
        if "{decade}" in pattern:
            asked += [(pattern.format(decade=d), d, True) for d in range(first - first % 10, last + 1, 10)]
        else:
            asked += [(pattern.format(year=y), y, False) for y in range(first, last + 1)]
    found = wiki.existing(c.lang, [t for t, _, _ in asked])
    by_decade: dict[int, list[tuple[Entry, int | None]]] = {}
    years: dict[int, list[tuple[Entry, int | None]]] = {}  # only from pages per year
    pages_of: dict[int, list[str]] = {}  # decade or year -> page urls
    for title, period, per_decade in asked:
        resolved = found.get(title)
        if resolved is None or str(period) not in resolved:  # missing, or a redirect to another page
            continue
        html = wiki.html(c.lang, resolved)
        rows = entries(html) or (bullet_entries(html) if c.lang == "de" else [])
        if not rows:
            log(f"  {c.code}: no table in {resolved}")
            continue
        decade = period - period % 10
        url = page_url(c.lang, resolved)
        pages_of.setdefault(decade, []).append(url)
        if not per_decade:
            pages_of[period] = [url]
        for e in rows:
            # A page per decade knows the year from its section rows; on a page per year an entry
            # can start in the year before ("10. Dezember 1984 – 6. Januar 1985"): it counts here.
            year = e.year if per_decade else period
            by_decade.setdefault(decade, []).append((e, year))
            if not per_decade:
                years.setdefault(period, []).append((e, year))
    out = []
    for decade, items in sorted(by_decade.items()):
        listed = unique(items)
        if len(listed) < 5:
            continue
        d_de, d_en = decade_label(decade, "de"), decade_label(decade, "en")
        out.append(
            {
                "id": f"nr1-{c.code}-{decade}s",
                "name": f"Nummer-eins-Hits {c.de}: {d_de}",
                "name_en": f"Number-one hits {c.en}: {d_en}",
                "description": f"Alle Singles, die in den {d_de}n {c.in_de} auf Platz 1 der Charts standen. "
                "Quelle: Wikipedia.",
                "description_en": f"Every single that reached number one {c.in_en} in the {d_en}. Source: Wikipedia.",
                "source": "Wikipedia",
                "license": "CC BY-SA 4.0",
                "url": pages_of[decade][0],
                "pages": pages_of[decade],
                "entries": listed,
            }
        )
    if c.by_year:
        for year, items in sorted(years.items()):
            listed = unique(items)
            if year < 1900 or len(listed) < 3:
                continue
            out.append(
                {
                    "id": f"nr1-{c.code}-{year}",
                    "name": f"Nummer-eins-Hits {c.de} {year}",
                    "name_en": f"Number-one hits {c.en} {year}",
                    "description": f"Alle Singles, die {year} {c.in_de} auf Platz 1 der Charts standen. "
                    "Quelle: Wikipedia.",
                    "description_en": f"Every single that reached number one {c.in_en} in {year}. Source: Wikipedia.",
                    "source": "Wikipedia",
                    "license": "CC BY-SA 4.0",
                    "url": pages_of[year][0],
                    "min_found": year_min_found(len(listed)),
                    "entries": listed,
                }
            )
    return out


def build_award(wiki: Wiki, award: dict, log) -> dict | None:
    rows = entries(wiki.html("en", award["page"]), first_table_only=False)
    if award["winners_only"]:
        rows = [e for e in rows if e.winner]
    listed = unique([(e, e.year) for e in rows])
    if len(listed) < 5:
        log(f"  {award['id']}: only {len(listed)} entries, skipped")
        return None
    out = {k: v for k, v in award.items() if k not in ("page", "winners_only")}
    out.update(source="Wikipedia", license="CC BY-SA 4.0", url=page_url("en", award["page"]), entries=listed)
    return out


def write(lists: list[dict], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for item in lists:
        text = json.dumps(item, ensure_ascii=False, indent=1)
        (directory / f"{item['id']}.json").write_text(text + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--only", nargs="*", help="country codes or award ids (default: all)")
    parser.add_argument("--out", type=Path, default=LISTS_DIR)
    args = parser.parse_args(argv)

    def log(msg: str) -> None:
        print(msg, file=sys.stderr, flush=True)

    wiki = Wiki()
    lists = []
    for award in AWARDS:
        if not args.only or award["id"] in args.only:
            log(f"{award['id']} ...")
            if item := build_award(wiki, award, log):
                lists.append(item)
    for c in COUNTRIES:
        if not args.only or c.code in args.only:
            log(f"{c.code} ...")
            lists += build_country(wiki, c, log)
    write(lists, args.out)
    for item in lists:
        log(f"{item['id']:40} {len(item['entries']):4}")
    log(f"{len(lists)} lists written to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
