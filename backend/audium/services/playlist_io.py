"""Playlists as files: reading M3U/M3U8, CSV and XSPF into entries, matching them with the library,
and writing a playlist as M3U8 or CSV.

Nothing here touches the disk or the network. A file the user uploads is text; a path in it is only a
key to look for in the database (the tracks' `rel_path`), never opened, so a path like
`../../etc/passwd` finds nothing and reads nothing. The music files are never read or written.

The match reuses the one of the chart lists (analysis/charts.py `Library`): artist and title with
additions like "(Remastered)", "- Live" and "feat. ..." ignored, or the MusicBrainz recording id.
Paths in M3U point at the system the list came from, so they are matched by their last parts
(`Artist/Album/01 Song.mp3`), not as a whole.
"""

import codecs
import csv
import io
import re
import unicodedata
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from functools import cached_property
from urllib.parse import unquote, urlparse

from sqlalchemy import Connection, select

from audium.analysis.charts import Library, norm_artist, norm_title, plain
from audium.db.schema import albums, library_roots, playlist_items, tracks
from audium.errors import BadRequest
from audium.services.playlists import MAX_ITEMS

MAX_BYTES = 5_000_000
MAX_ENTRIES = MAX_ITEMS
FORMATS = ("m3u", "csv", "xspf")
MAX_TEXT = 300  # what is kept of one name of the file
MAX_CANDIDATES = 1000  # tracks with the same file name that are compared by their folders

_MBID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I)
_FORMULA = "=+-@\t\r"  # a spreadsheet reads a cell that starts with one of these as a formula


@dataclass
class Entry:
    artist: str = ""
    title: str = ""
    path: str | None = None
    mbid: str | None = None


@dataclass
class Parsed:
    format: str
    name: str | None
    entries: list[Entry] = field(default_factory=list)


# --- reading a file --------------------------------------------------------------------------


def decode(data: bytes) -> str:
    """The text of an uploaded file: UTF-8 (with or without byte order mark), UTF-16 with its mark,
    else Windows-1252 (old .m3u files). A file with binary content is no playlist."""
    if not data.strip():
        raise BadRequest("the file is empty")
    if len(data) > MAX_BYTES:
        raise BadRequest(f"the file is larger than {MAX_BYTES // 1_000_000} MB")
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError as e:
            raise BadRequest("this does not look like a playlist file") from e
    if b"\x00" in data:
        raise BadRequest("this does not look like a playlist file")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def _short(s: str) -> str:
    return " ".join(s.split())[:MAX_TEXT]


def _stem(filename: str) -> str:
    base = re.split(r"[\\/]", filename.strip())[-1]
    return base.rsplit(".", 1)[0] if "." in base.strip(".") else base


def detect_format(filename: str, text: str) -> str:
    """m3u, csv or xspf: by what the file starts with, else by its extension."""
    head = text.lstrip()[:200].lower()
    if head.startswith("<"):
        return "xspf"
    if head.startswith("#extm3u"):
        return "m3u"
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    if ext in ("m3u", "m3u8"):
        return "m3u"
    if ext == "xspf":
        return "xspf"
    if ext in ("csv", "tsv"):
        return "csv"
    # a .txt or a file without extension: a table when its first line names the columns, else a list of paths
    first = text.lstrip().split("\n", 1)[0]
    cells = {c.strip().strip('"').lower() for c in re.split(r"[,;\t]", first)}
    return "csv" if cells & set(_TITLE) and cells & set(_ARTIST) else "m3u"


def parse(filename: str, data: bytes) -> Parsed:
    """The entries of an uploaded file, in its order; BadRequest with a message that says what to do."""
    text = decode(data)
    kind = detect_format(filename, text)
    parsed = {"m3u": _parse_m3u, "csv": _parse_csv, "xspf": _parse_xspf}[kind](text)
    parsed.name = _short(parsed.name or "") or _short(_stem(filename)) or None
    if not parsed.entries:
        raise BadRequest("the file has no tracks")
    if len(parsed.entries) > MAX_ENTRIES:
        raise BadRequest(f"the file has more than {MAX_ENTRIES} tracks")
    return parsed


def _as_path(line: str) -> str | None:
    """A file path for the match; None for an address on the net (nothing to find on this server)."""
    if re.match(r"(?i)file:", line):
        url = urlparse(line)
        return unquote(url.path or line[5:])
    if re.match(r"[a-z][a-z0-9+.-]+://", line, re.I):
        return None
    return line


def _display(artist: str, title: str) -> tuple[str, str]:
    """The info of #EXTINF ("Artist - Title") as artist and title."""
    for sep in (" - ", " – "):
        if sep in title:
            a, _, t = title.partition(sep)
            return _short(a), _short(t)
    return _short(artist), _short(title)


def _parse_m3u(text: str) -> Parsed:
    parsed = Parsed("m3u", None)
    info: tuple[str, str] | None = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            upper = line.upper()
            if upper.startswith("#EXTINF:"):
                info = _display("", line[8:].partition(",")[2].strip())
            elif upper.startswith("#PLAYLIST:"):
                parsed.name = line[10:].strip() or parsed.name
            continue
        artist, title = info or ("", "")
        path = _as_path(line)
        if not title and path is None:
            title = _short(line)  # an address with no description: shown as the missing track it is
        parsed.entries.append(Entry(artist, title, path))
        info = None
        if len(parsed.entries) > MAX_ENTRIES:
            break
    return parsed


# Column names (lower case) of the exports: Exportify (Spotify), TuneMyMusic, Deezer and Apple tools,
# and this export's own.
_TITLE = ("track name", "track title", "title", "titel", "song", "song title", "trackname", "track")
_ARTIST = ("artist name(s)", "artist name", "artist", "artists", "interpret", "künstler", "kuenstler", "artistname")


def _unformula(cell: str) -> str:
    """Undoes the quote that export_csv puts before a cell that a spreadsheet would run as a formula."""
    return cell[1:] if cell[:1] == "'" and cell[1:2] and cell[1] in _FORMULA else cell


def _parse_csv(text: str) -> Parsed:
    first = text.split("\n", 1)[0]
    try:
        dialect = csv.Sniffer().sniff(first, delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel  # one column only, or nothing to tell from; the column check says more
    try:
        reader = csv.DictReader(io.StringIO(text), dialect=dialect)
        header = {(h or "").strip().lower(): h for h in reader.fieldnames or []}
        title_col = next((header[n] for n in _TITLE if n in header), None)
        artist_col = next((header[n] for n in _ARTIST if n in header), None)
        if title_col is None or artist_col is None:
            found = ", ".join(h.strip() for h in header.values() if h) or "none"
            raise BadRequest(f"the CSV needs a column for the title and one for the artist (found: {found})")
        entries = []
        for row in reader:
            title = _short(_unformula(row.get(title_col) or ""))
            if not title:
                continue
            entries.append(Entry(_short(_unformula(row.get(artist_col) or "")), title))
            if len(entries) > MAX_ENTRIES:
                break
    except csv.Error as e:
        raise BadRequest("the CSV file is damaged and cannot be read") from e
    return Parsed("csv", None, entries)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _parse_xspf(text: str) -> Parsed:
    # An entity declaration is how a small file expands into gigabytes; XSPF needs none.
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", text, re.I):
        raise BadRequest("the XSPF file uses a DOCTYPE, which is not allowed")
    try:
        root = ET.fromstring(text)  # noqa: S314 - no DOCTYPE, so no entities (checked above)
    except ET.ParseError as e:
        raise BadRequest("the XSPF file is not valid XML") from e
    if _local(root.tag) != "playlist":
        raise BadRequest("this does not look like a playlist file")
    name = next((_short(c.text or "") for c in root if _local(c.tag) == "title"), None)
    parsed = Parsed("xspf", name)
    for track_list in (c for c in root if _local(c.tag) == "trackList"):
        for node in (c for c in track_list if _local(c.tag) == "track"):
            f = {_local(c.tag): (c.text or "").strip() for c in node}
            artist, title = _short(f.get("creator", "")), _short(f.get("title", ""))
            path = _as_path(f["location"]) if f.get("location") else None
            mbid = _MBID.search(f.get("identifier", ""))
            if not title and not path and not mbid:
                continue
            parsed.entries.append(Entry(artist, title, path, mbid.group(0).lower() if mbid else None))
            if len(parsed.entries) > MAX_ENTRIES:
                return parsed
    return parsed


# --- matching with the library ---------------------------------------------------------------


def _fold_path(s: str) -> str:
    return unicodedata.normalize("NFC", s).casefold()


def _path_parts(path: str) -> list[str]:
    """The folders and the file name of a path from any system, without drive letter, "." and ".."."""
    parts = [_fold_path(p) for p in re.split(r"[\\/]+", path.strip()) if p and p not in (".", "..")]
    if parts and re.fullmatch(r"[a-z]:", parts[0]):
        parts = parts[1:]
    return parts


def _stem_of(name: str) -> str:
    return name.rsplit(".", 1)[0] if "." in name.strip(".") else name


@dataclass(frozen=True)
class Hit:
    track_id: int
    sure: bool


def _file_name_title(path: str) -> str:
    """The title part of a file name like "Artist - Title.mp3" ("" if it has no such part)."""
    return _stem_of(re.split(r"[\\/]", path.strip())[-1]).partition(" - ")[2]


class Matcher:
    """The library's present tracks, indexed for the entries of a file (built once per import).

    Only the tracks whose title could be one of the entries' are indexed in full (names reduced, versions
    ranked): for a library of 100,000 tracks that is most of the work, and the answer does not change,
    because an entry can only match a track with the same reduced title or the same MusicBrainz id."""

    def __init__(self, conn: Connection, entries: list[Entry]) -> None:
        rows = conn.execute(
            select(
                tracks.c.id,
                tracks.c.title,
                tracks.c.artist_name,
                tracks.c.mb_recording_id,
                tracks.c.year,
                tracks.c.rel_path,
                albums.c.title.label("album"),
                albums.c.compilation,
                albums.c.release_type,
            )
            .join(albums, albums.c.id == tracks.c.album_id)
            .where(tracks.c.missing_since.is_(None))
            .order_by(tracks.c.id)
        ).all()
        titles = {norm_title(e.title) for e in entries if e.title}
        titles |= {norm_title(t) for e in entries if e.path and (t := _file_name_title(e.path))}
        mbids = {e.mbid.lower() for e in entries if e.mbid}
        wanted = [r for r in rows if norm_title(r.title or "") in titles or (r.mb_recording_id or "").lower() in mbids]
        self.library = Library.of(wanted)
        self.raw = {r.id: (r.title or "", r.artist_name or "") for r in wanted}
        self._rel_paths = [(r.id, r.rel_path) for r in rows]

    @cached_property
    def paths(self):
        """The tracks by file name, by folder and file name, and by file name without extension. Only a
        file with paths needs them, and for 100,000 tracks that is worth skipping for a CSV."""
        by_name: dict[str, list[tuple[int, list[str]]]] = {}
        by_parent: dict[tuple[str, str], list[tuple[int, list[str]]]] = {}
        by_stem: dict[str, list[int]] = {}
        for track_id, rel_path in self._rel_paths:
            parts = _path_parts(rel_path)
            if not parts:
                continue
            by_name.setdefault(parts[-1], []).append((track_id, parts))
            if len(parts) > 1:
                by_parent.setdefault((parts[-2], parts[-1]), []).append((track_id, parts))
            by_stem.setdefault(_stem_of(parts[-1]), []).append(track_id)
        return by_name, by_parent, by_stem

    def find(self, entry: Entry) -> Hit | None:
        # A sure match by the path, else by the tags, else the best guess of either, else the file's name.
        by_path = self._by_path(entry) if entry.path else None
        if by_path and by_path.sure:
            return by_path
        by_tags = self._by_tags(entry.artist, entry.title, entry.mbid)
        if by_tags and by_tags.sure:
            return by_tags
        return by_path or by_tags or (self._by_file_name(entry.path) if entry.path else None)

    def _by_tags(self, artist: str, title: str, mbid: str | None = None) -> Hit | None:
        if not title or (not artist and not mbid):
            return None
        found = self.library.find(artist, title, mbid)
        if found is None:
            return None
        # Sure when the tags say the same once spelling is set aside; "Song (Remastered)" for "Song" is a guess.
        mine_title, mine_artist = self.raw[found]
        same = plain(title) == plain(mine_title) and norm_artist(artist)[0] == norm_artist(mine_artist)[0]
        return Hit(found, same or bool(mbid and mbid.lower() in self.library.by_mbid))

    def _by_path(self, entry: Entry) -> Hit | None:
        parts = _path_parts(entry.path or "")
        if not parts:
            return None
        by_name, by_parent, by_stem = self.paths
        name = parts[-1]
        everyone = by_name.get(name, [])
        candidates = everyone
        if len(parts) > 1 and (nearer := by_parent.get((parts[-2], name))):
            candidates = nearer
        if not candidates:
            stem = by_stem.get(_stem_of(name), [])  # the same file in another format
            return Hit(stem[0], False) if stem else None

        def depth(candidate: tuple[int, list[str]]) -> int:
            n = 0
            for a, b in zip(reversed(parts), reversed(candidate[1]), strict=False):
                if a != b:
                    break
                n += 1
            return n

        scored = sorted(((depth(c), c[0]) for c in candidates[:MAX_CANDIDATES]), key=lambda s: (-s[0], s[1]))
        best = [track for score, track in scored if score == scored[0][0]]
        if len(best) == 1 and (len(everyone) == 1 or scored[0][0] >= 2):
            return Hit(best[0], True)
        # Several files with this name and the same folders: the tags of the entry decide, if it has any.
        if (tagged := self._by_tags(entry.artist, entry.title, entry.mbid)) and tagged.track_id in best:
            return Hit(tagged.track_id, True)
        return Hit(best[0], False)

    def _by_file_name(self, path: str) -> Hit | None:
        """ "Artist - Title.mp3": a file name that holds both, when nothing else matched."""
        artist, sep, title = _stem_of(re.split(r"[\\/]", path.strip())[-1]).partition(" - ")
        hit = self._by_tags(artist, title) if sep else None
        return Hit(hit.track_id, False) if hit else None


@dataclass
class Result:
    entry: Entry
    hit: Hit | None


def match_all(matcher: Matcher, entries: list[Entry]) -> list[Result]:
    """One result per entry, in order; an entry that repeats is looked up once."""
    cache: dict[tuple, Hit | None] = {}
    out = []
    for e in entries:
        key = (e.artist, e.title, e.path, e.mbid)
        if key not in cache:
            cache[key] = matcher.find(e)
        out.append(Result(e, cache[key]))
    return out


def import_tracks(conn: Connection, ids: set[int]) -> dict[int, dict]:
    """What the preview shows of the tracks it found."""
    out: dict[int, dict] = {}
    wanted = sorted(ids)
    for i in range(0, len(wanted), 2000):
        for r in conn.execute(
            select(
                tracks.c.id,
                tracks.c.title,
                tracks.c.artist_name,
                tracks.c.duration_ms,
                albums.c.title.label("album"),
            )
            .join(albums, albums.c.id == tracks.c.album_id)
            .where(tracks.c.id.in_(wanted[i : i + 2000]))
        ):
            out[r.id] = {
                "id": r.id,
                "title": r.title,
                "artist": r.artist_name,
                "album": r.album,
                "duration_ms": r.duration_ms,
            }
    return out


def shown(entry: Entry) -> tuple[str, str]:
    """What the preview calls an entry: its artist and title, or for a bare path the file's name."""
    if entry.title:
        return entry.artist, entry.title
    name = re.split(r"[\\/]", (entry.path or "").rstrip("\\/"))[-1]
    return "", _short(_stem_of(name)) or "?"


# --- writing a playlist ----------------------------------------------------------------------


def export_rows(conn: Connection, playlist_id: int) -> tuple[list, dict[int, str]]:
    """The playlist's tracks in order (missing files and placeholders left out) and, when the library
    has several folders, the prefix that tells them apart (the folder's own name)."""
    rows = conn.execute(
        select(
            tracks.c.title,
            tracks.c.artist_name,
            albums.c.title.label("album"),
            tracks.c.duration_ms,
            tracks.c.rel_path,
            tracks.c.root_id,
        )
        .select_from(
            playlist_items.join(tracks, tracks.c.id == playlist_items.c.track_id).join(
                albums, albums.c.id == tracks.c.album_id
            )
        )
        .where(playlist_items.c.playlist_id == playlist_id, tracks.c.missing_since.is_(None))
        .order_by(playlist_items.c.position, playlist_items.c.id)
    ).all()
    roots = conn.execute(select(library_roots.c.id, library_roots.c.path).where(library_roots.c.enabled)).all()
    prefixes = {r.id: r.path.replace("\\", "/").rstrip("/").rsplit("/", 1)[-1] for r in roots} if len(roots) > 1 else {}
    return rows, prefixes


def _line(s: str) -> str:
    return " ".join(s.split())


def export_m3u8(name: str, rows: list, prefixes: dict[int, str]) -> bytes:
    """Extended M3U in UTF-8: `#EXTINF` with the length in seconds and "Artist - Title", then the path
    relative to the music folder (with the folder's name in front when there are several)."""
    lines = ["#EXTM3U", f"#PLAYLIST:{_line(name)}"]
    for r in rows:
        lines.append(f"#EXTINF:{round(r.duration_ms / 1000)},{_line(r.artist_name)} - {_line(r.title)}")
        prefix = prefixes.get(r.root_id)
        lines.append(f"{prefix}/{r.rel_path}" if prefix else r.rel_path)
    return ("\n".join(lines) + "\n").encode("utf-8")


def _safe_cell(s: str) -> str:
    return "'" + s if s[:1] and s[0] in _FORMULA else s


def export_csv(rows: list) -> bytes:
    """Artist, title, album and length in seconds. UTF-8 with a byte order mark, so that Excel shows the
    umlauts right; a cell a spreadsheet would run as a formula gets a quote in front (read_csv removes it)."""
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(["Artist", "Title", "Album", "Duration"])
    for r in rows:
        writer.writerow(
            [
                _safe_cell(_line(r.artist_name)),
                _safe_cell(_line(r.title)),
                _safe_cell(_line(r.album)),
                round(r.duration_ms / 1000),
            ]
        )
    return codecs.BOM_UTF8 + out.getvalue().encode("utf-8")


def file_name(name: str, extension: str) -> str:
    """A name for the download: no folders, no characters a file system refuses."""
    base = re.sub(r'[\x00-\x1f<>:"/\\|?*]+', " ", name)
    base = " ".join(base.split()).strip(". ")[:100] or "playlist"
    return f"{base}.{extension}"
