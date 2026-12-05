"""Turn a playlist exported as CSV (Exportify and similar: one row per track with "Track Name" and
"Artist Name(s)" columns) into a list file for data/lists/ (see analysis/charts.py).

Only artist and title are kept, in playlist order and without repeats; everything else in the
export (account names, dates, service ids) stays out of the repository.

    docker compose -f docker-compose.dev.yml run --rm dev python -m audium.devtools.import_list_csv \\
        playlist.csv --id mix-rock-90s --name "Rock der 90er" --name-en "90s Rock"
"""

import argparse
import csv
import io
import re
import sys
from pathlib import Path

from audium.analysis.charts import LISTS_DIR, norm_artist, norm_title
from audium.devtools.fetch_lists import write

ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
TITLE_COLUMNS = ("Track Name", "Title", "Titel", "Song")
ARTIST_COLUMNS = ("Artist Name(s)", "Artist", "Artists", "Interpret", "Künstler")


def _column(header: list[str], names: tuple[str, ...]) -> str:
    for name in names:
        if name in header:
            return name
    raise ValueError(
        f"no column named one of {', '.join(names)} (found: {', '.join(header)}); "
        "rename the column in the file or export it with a header row"
    )


def read_entries(text: str) -> list[dict]:
    """The tracks of the export as list entries, first occurrence wins."""
    text = text.removeprefix("﻿")  # Excel and others start UTF-8 files with a byte order mark
    try:
        dialect = csv.Sniffer().sniff(text.split("\n", 1)[0], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel  # one column only, or nothing to tell from; the column check says more
    reader = csv.DictReader(io.StringIO(text), dialect=dialect)
    header = reader.fieldnames or []
    title_col, artist_col = _column(header, TITLE_COLUMNS), _column(header, ARTIST_COLUMNS)
    seen: set[tuple[str, str]] = set()
    entries = []
    for row in reader:
        artist, title = (row.get(artist_col) or "").strip(), (row.get(title_col) or "").strip()
        if not artist or not title:
            continue
        key = (norm_artist(artist)[1], norm_title(title))
        if key in seen:
            continue
        seen.add(key)
        entries.append({"artist": artist, "title": title, "mbid": None, "note": None})
    return entries


def build(text: str, args: argparse.Namespace) -> dict:
    entries = read_entries(text)
    if not entries:
        raise ValueError("the file has no tracks")
    item = {
        "id": args.id,
        "name": args.name,
        "name_en": args.name_en,
        "description": args.description,
        "description_en": args.description_en,
        "source": args.source,
        "license": args.license,
        "url": args.url,
        # An export is a mix of one's own: only the tracks the library has, unlike charts.
        "show_missing": args.show_missing,
    }
    if args.min_found:
        item["min_found"] = args.min_found
    item["entries"] = entries
    return item


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("csv", type=Path)
    parser.add_argument("--id", required=True, help="lower case, digits and dashes; never rename later")
    parser.add_argument("--name", required=True, help="German name")
    parser.add_argument("--name-en", required=True)
    parser.add_argument("--description")
    parser.add_argument("--description-en")
    parser.add_argument("--source", default="audium")
    parser.add_argument("--license", default="")
    parser.add_argument("--url")
    parser.add_argument("--min-found", type=int, help="entries the library needs (default: 20 %%, at least 10)")
    parser.add_argument(
        "--show-missing",
        action="store_true",
        help="grey out the entries the library lacks, like charts (default: a mix shows only what one has)",
    )
    parser.add_argument("--out", type=Path, default=LISTS_DIR)
    args = parser.parse_args(argv)
    if not ID.fullmatch(args.id):
        parser.error("--id: lower case letters, digits and dashes only, e.g. mix-rock-90s")
    item = build(args.csv.read_text(encoding="utf-8"), args)
    write([item], args.out)
    print(f"{item['id']}: {len(item['entries'])} entries written to {args.out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
