"""A cover of its own for every playlist from a list (charts.py), with what is in it written on it:
"Nr.-1-Hits / 70er / Deutschland" over a band in the country's flag colours, or "Grammy / Aufnahme
des Jahres" for a list that is not a country's.

The text follows the language, so there are two covers per playlist: auto_playlists.cover_hash
has the German one, cover_hash_en the English one, and services/auto.py hands out the one in the
user's language. Both go into the cover store like any other cover, so the web player, the apps
and Subsonic's coverArt load them without knowing anything about them.

They are kept in auto_playlist_covers under "<playlist key>@<lang>:<fingerprint>"; the
fingerprint changes with the text and the design, so a new list name or a new DESIGN makes a
new cover and the old one is dropped. Like the genre covers (genre_covers.py) a cover is only
made when there is none yet or its files are gone.
"""

import colorsys
import functools
import io
import re
import zlib
from collections.abc import Callable, Iterable
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from sqlalchemy import Connection, delete, select, update

from audium.analysis import charts
from audium.db.dialect import insert_for
from audium.db.engine import Database
from audium.db.schema import auto_playlist_covers, auto_playlists
from audium.i18n import LANGS, tr
from audium.logging import get_logger
from audium.scanner.covers import CoverStore
from audium.util import now_ms

log = get_logger(__name__)

PREFIX = "chart:"
DESIGN = 1  # raise when the look changes: every chart cover is made again
SIZE = 600
_MARGIN = 44
_BAND = 112  # the colour band at the bottom
_WHITE = (255, 255, 255)
_SOFT = (232, 232, 236)

_NR1 = re.compile(r"^nr1-([a-z]{2})-(\d{4})(s?)$")

# German name (the key for i18n.tr), hue of the background (spread around the colour wheel so the
# countries differ even in the smallest tile) and the flag drawn into the band.
_COUNTRIES: dict[str, tuple[str, int]] = {
    "at": ("Österreich", 350),
    "es": ("Spanien", 20),
    "de": ("Deutschland", 42),
    "it": ("Italien", 130),
    "ca": ("Kanada", 170),
    "kr": ("Südkorea", 195),
    "us": ("USA", 218),
    "uk": ("Großbritannien", 245),
    "fr": ("Frankreich", 275),
    "jp": ("Japan", 310),
    "ch": ("Schweiz", 335),
}


@dataclass(frozen=True)
class Label:
    kicker: str | None  # small line on top
    title: str  # the big line: decade, year or the list's main name
    subtitle: str | None  # country or the rest of the list's name
    country: str | None  # two letters, for the colours and the flag
    period: int | None  # the year or the decade's first year


def _decade(year: int) -> str:
    """ "70" for the 1970s; the decades at a turn of the century keep it: "2000", never "00"."""
    return str(year) if year % 100 == 0 else f"{year % 100:02d}"


def is_chart_key(key: str) -> bool:
    return key.startswith(PREFIX)


def label(chart: charts.ChartList, lang: str) -> Label:
    """What the cover says, in `lang`."""
    if m := _NR1.match(chart.id):
        cc, year, decade = m.group(1), int(m.group(2)), bool(m.group(3))
        country = _COUNTRIES.get(cc)
        return Label(
            kicker=tr(lang, "Nr.-1-Hits"),
            title=tr(lang, "{d}er", d=_decade(year)) if decade else str(year),
            subtitle=tr(lang, country[0]) if country else cc.upper(),
            country=cc if country else None,
            period=year,
        )
    # "Grammy: Song des Jahres": the part that tells the lists of one award apart is the big one.
    name = chart.name_en if lang == "en" else chart.name
    head, _, rest = name.partition(": ")
    if rest.strip():
        return Label(kicker=head.strip(), title=rest.strip(), subtitle=None, country=None, period=None)
    return Label(kicker=None, title=name.strip(), subtitle=None, country=None, period=None)


def fingerprint(lab: Label) -> str:
    raw = "|".join(str(v) for v in (DESIGN, lab.kicker, lab.title, lab.subtitle, lab.country, lab.period))
    return f"{zlib.crc32(raw.encode()):08x}"


def cover_key(key: str, chart: charts.ChartList, lang: str) -> str:
    return f"{key}@{lang}:{fingerprint(label(chart, lang))}"


# --- drawing -------------------------------------------------------------------------------


# A bold font from the system if there is one (the image installs it); else Pillow's own, which
# has no umlauts. Nothing is fetched at run time.
FONT_PATHS = ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",)


@functools.lru_cache(maxsize=64)
def _font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in FONT_PATHS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def _stroke(size: int) -> int:
    # DejaVu Sans Bold is bold already; Pillow's own font has one weight: a stroke in the text's colour
    # makes it bold.
    return 0 if getattr(_font(size), "path", None) else max(1, size // 26)


def _width(text: str, size: int) -> float:
    return _font(size).getlength(text) + 2 * _stroke(size)


def _fit(text: str, max_size: int, width: int) -> int:
    size = max_size
    while size > 14 and _width(text, size) > width:
        size = int(size * 0.94)
    return size


def _wrap(text: str, max_size: int, width: int, max_lines: int) -> tuple[list[str], int]:
    """The text in at most `max_lines` lines of `width`, as big as that allows (up to max_size)."""
    size = max_size
    while True:
        lines: list[str] = []
        for word in text.split():
            if lines and _width(f"{lines[-1]} {word}", size) <= width:
                lines[-1] = f"{lines[-1]} {word}"
            else:
                lines.append(word)
        if size <= 14 or (len(lines) <= max_lines and all(_width(line, size) <= width for line in lines)):
            return lines, size
        size = int(size * 0.94)


def _rgb(hue: float, lightness: float, saturation: float) -> np.ndarray:
    return np.array(colorsys.hls_to_rgb(hue % 1, lightness, saturation)) * 255


def _hue(chart_id: str, lab: Label) -> float:
    if lab.country:
        return _COUNTRIES[lab.country][1] / 360
    return (zlib.crc32(chart_id.encode()) % 360) / 360


def _background(hue: float, turn: float) -> Image.Image:
    """A diagonal gradient from the hue to a darker, slightly shifted one. Dark enough for white text."""
    start, end = _rgb(hue, 0.32, 0.55), _rgb(hue + 0.06, 0.14, 0.6)
    angle = np.pi / 4 + 2 * np.pi * turn
    ramp = np.linspace(-1, 1, SIZE)
    t = ramp[None, :] * np.cos(angle) + ramp[:, None] * np.sin(angle)
    t = ((t - t.min()) / (t.max() - t.min()))[..., None]
    pixels = start * (1 - t) + end * t
    return Image.fromarray(np.clip(pixels, 0, 255).astype(np.uint8), "RGB")


Box = tuple[int, int, int, int]


def _stripes(draw: ImageDraw.ImageDraw, box: Box, colors: list[str], vertical: bool, weights=None) -> None:
    x0, y0, x1, y1 = box
    weights = weights or [1] * len(colors)
    total, done = sum(weights), 0
    for color, w in zip(colors, weights, strict=True):
        if vertical:
            a, b = x0 + (x1 - x0) * done // total, x0 + (x1 - x0) * (done + w) // total
            draw.rectangle((a, y0, b, y1), fill=color)
        else:
            a, b = y0 + (y1 - y0) * done // total, y0 + (y1 - y0) * (done + w) // total
            draw.rectangle((x0, a, x1, b), fill=color)
        done += w


def _disc(draw: ImageDraw.ImageDraw, box: Box, radius: float, fill: str) -> None:
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=fill)


def _flag_ch(draw, box):
    draw.rectangle(box, fill="#DA291C")
    cx, cy, h = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, box[3] - box[1]
    arm, half = h * 0.3, h * 0.1
    draw.rectangle((cx - arm, cy - half, cx + arm, cy + half), fill="#FFFFFF")
    draw.rectangle((cx - half, cy - arm, cx + half, cy + arm), fill="#FFFFFF")


def _flag_jp(draw, box):
    draw.rectangle(box, fill="#FFFFFF")
    _disc(draw, box, (box[3] - box[1]) * 0.3, "#BC002D")


def _flag_kr(draw, box):
    draw.rectangle(box, fill="#FFFFFF")
    cx, cy, r = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, (box[3] - box[1]) * 0.3
    draw.pieslice((cx - r, cy - r, cx + r, cy + r), 180, 360, fill="#CD2E3A")
    draw.pieslice((cx - r, cy - r, cx + r, cy + r), 0, 180, fill="#0047A0")


def _flag_ca(draw, box):
    _stripes(draw, box, ["#D80621", "#FFFFFF", "#D80621"], vertical=True, weights=[1, 2, 1])
    cx, cy, r = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, (box[3] - box[1]) * 0.3
    draw.polygon([(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)], fill="#D80621")


def _flag_us(draw, box):
    _stripes(draw, box, ["#B22234", "#FFFFFF"] * 6 + ["#B22234"], vertical=False)
    x0, y0, x1, y1 = box
    draw.rectangle((x0, y0, x0 + (x1 - x0) * 0.4, y0 + (y1 - y0) * 7 / 13), fill="#3C3B6E")


def _flag_uk(draw, box):
    x0, y0, x1, y1 = box
    h = y1 - y0
    draw.rectangle(box, fill="#012169")
    for width, color in ((h * 0.3, "#FFFFFF"), (h * 0.1, "#C8102E")):
        draw.line((x0, y0, x1, y1), fill=color, width=int(width))
        draw.line((x0, y1, x1, y0), fill=color, width=int(width))
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    for half, color in ((h * 0.17, "#FFFFFF"), (h * 0.1, "#C8102E")):
        draw.rectangle((x0, cy - half, x1, cy + half), fill=color)
        draw.rectangle((cx - half, y0, cx + half, y1), fill=color)


_FLAGS: dict[str, Callable[[ImageDraw.ImageDraw, Box], None]] = {
    "de": lambda d, b: _stripes(d, b, ["#000000", "#DD0000", "#FFCE00"], vertical=False),
    "at": lambda d, b: _stripes(d, b, ["#C8102E", "#FFFFFF", "#C8102E"], vertical=False),
    "es": lambda d, b: _stripes(d, b, ["#AA151B", "#F1BF00", "#AA151B"], vertical=False, weights=[1, 2, 1]),
    "fr": lambda d, b: _stripes(d, b, ["#002654", "#FFFFFF", "#CE1126"], vertical=True),
    "it": lambda d, b: _stripes(d, b, ["#008C45", "#F4F9FF", "#CD212A"], vertical=True),
    "ch": _flag_ch,
    "jp": _flag_jp,
    "kr": _flag_kr,
    "ca": _flag_ca,
    "us": _flag_us,
    "uk": _flag_uk,
}


def _band(draw: ImageDraw.ImageDraw, lab: Label, hue: float) -> None:
    box = (0, SIZE - _BAND, SIZE, SIZE)
    if lab.country in _FLAGS:
        _FLAGS[lab.country](draw, box)
    else:  # no country: a band in a lighter tone of the cover's own colour
        draw.rectangle(box, fill=tuple(int(v) for v in _rgb(hue, 0.62, 0.55)))


def render(chart_id: str, lab: Label) -> bytes:
    """The cover as PNG bytes; the same label always gives the same bytes."""
    hue = _hue(chart_id, lab)
    # Decades of one country also differ in the gradient's direction.
    turn = ((lab.period or 0) // 10 % 8) / 8 if lab.period else (zlib.crc32(chart_id.encode()) % 8) / 8
    img = _background(hue, turn)
    draw = ImageDraw.Draw(img)
    _band(draw, lab, hue)

    width = SIZE - 2 * _MARGIN
    lines: list[tuple[str, int, tuple[int, int, int]]] = []  # (text, size, colour)
    gap_after: list[int] = []
    if lab.kicker:
        lines.append((lab.kicker, _fit(lab.kicker, 50 if lab.period else 64, width), _SOFT))
        gap_after.append(18)
    if lab.period:
        lines.append((lab.title, _fit(lab.title, 230, width), _WHITE))
        gap_after.append(22)
    else:
        title_lines, size = _wrap(lab.title, 130, width, 3)
        lines += [(t, size, _WHITE) for t in title_lines]
        gap_after += [10] * (len(title_lines) - 1) + [22]
    if lab.subtitle:
        lines.append((lab.subtitle, _fit(lab.subtitle, 66, width), _WHITE))
        gap_after.append(22)

    # Each line from the top of its letters to the baseline, the block centred above the band.
    boxes = [_font(size).getbbox(text, anchor="ls", stroke_width=_stroke(size)) for text, size, _ in lines]
    heights = [-b[1] for b in boxes]
    total = sum(heights) + sum(gap_after[:-1])
    y = max(_MARGIN, (SIZE - _BAND - total) // 2)
    for (text, size, color), height, gap in zip(lines, heights, gap_after, strict=True):
        y += height
        draw.text(
            (_MARGIN, y), text, font=_font(size), fill=color, anchor="ls", stroke_width=_stroke(size), stroke_fill=color
        )
        y += gap

    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


# --- storing -------------------------------------------------------------------------------


def _lists() -> dict[str, charts.ChartList]:
    return {c.id: c for c in charts.load()}


def _saved(conn: Connection) -> dict[str, str]:
    rows = conn.execute(
        select(auto_playlist_covers.c.key, auto_playlist_covers.c.hash).where(
            auto_playlist_covers.c.key.startswith(PREFIX, autoescape=True)
        )
    )
    return {r.key: r.hash for r in rows}


def _wanted(key: str, lists: dict[str, charts.ChartList]) -> dict[str, str]:
    """{lang: cover key} for a playlist key; empty when its list is gone."""
    chart = lists.get(key[len(PREFIX) :])
    return {lang: cover_key(key, chart, lang) for lang in LANGS} if chart else {}


def stored(conn: Connection, key: str) -> tuple[str | None, str | None]:
    """The stored (German, English) cover of a chart playlist, as far as made yet.
    Called once per playlist while the generation writes: one query by prefix, without reading
    the list files for the fingerprint. A cover of an older text may still be returned; refresh
    replaces it in the same generation."""
    rows = conn.execute(
        select(auto_playlist_covers.c.key, auto_playlist_covers.c.hash)
        .where(auto_playlist_covers.c.key.startswith(f"{key}@", autoescape=True))
        .order_by(auto_playlist_covers.c.created_at)
    )
    by_lang = {r.key[len(key) + 1 :].split(":", 1)[0]: r.hash for r in rows}  # the newest wins
    return by_lang.get("de"), by_lang.get("en")


def _playlist_keys(conn: Connection) -> list[str]:
    return list(
        conn.execute(
            select(auto_playlists.c.key).where(
                auto_playlists.c.key.startswith(PREFIX, autoescape=True), auto_playlists.c.status != "dismissed"
            )
        ).scalars()
    )


def _todo(conn: Connection, store: CoverStore) -> list[tuple[str, str, Label]]:
    """Covers still to make: (cover key, list id, label)."""
    lists, saved = _lists(), _saved(conn)
    todo = []
    for key in _playlist_keys(conn):
        for lang, ck in _wanted(key, lists).items():
            digest = saved.get(ck)
            if digest is None or not store.exists(digest):
                chart_id = key[len(PREFIX) :]
                todo.append((ck, chart_id, label(lists[chart_id], lang)))
    return todo


def _make(store: CoverStore, todo: Iterable[tuple[str, str, Label]]) -> dict[str, str]:
    made = {}
    for ck, chart_id, lab in todo:
        result = store.ingest(render(chart_id, lab))
        if result is not None:
            made[ck] = result[0]
    return made


def _save(conn: Connection, made: dict[str, str]) -> None:
    ts = now_ms()
    for ck, digest in made.items():
        stmt = insert_for(conn, auto_playlist_covers).values(key=ck, hash=digest, created_at=ts)
        conn.execute(
            stmt.on_conflict_do_update(
                index_elements=[auto_playlist_covers.c.key], set_={"hash": digest, "created_at": ts}
            )
        )
        # The cover of an older text or design for the same playlist and language goes.
        stem = ck.rsplit(":", 1)[0] + ":"
        conn.execute(
            delete(auto_playlist_covers).where(
                auto_playlist_covers.c.key.startswith(stem, autoescape=True), auto_playlist_covers.c.key != ck
            )
        )


def _link(conn: Connection) -> None:
    """Every chart playlist shows its stored covers."""
    lists, saved = _lists(), _saved(conn)
    for key in _playlist_keys(conn):
        wanted = _wanted(key, lists)
        de, en = saved.get(wanted.get("de", "")), saved.get(wanted.get("en", ""))
        if de is None:
            continue  # not made (yet): the first track's cover stays
        conn.execute(
            update(auto_playlists)
            .where(
                auto_playlists.c.key == key,
                auto_playlists.c.cover_hash.is_distinct_from(de) | auto_playlists.c.cover_hash_en.is_distinct_from(en),
            )
            .values(cover_hash=de, cover_hash_en=en)
        )


def refresh(conn: Connection, store: CoverStore) -> int:
    """Make the missing covers and link them, in one transaction. Returns how many were made."""
    made = _make(store, _todo(conn, store))
    _save(conn, made)
    _link(conn)
    return len(made)


def refresh_in(db: Database, store: CoverStore) -> int:
    """Like refresh, but the images are made outside of any write transaction."""
    with db.read() as conn:
        todo = _todo(conn, store)
    made = _make(store, todo)
    with db.write() as conn:
        _save(conn, made)
        _link(conn)
    if made:
        log.info("chart_covers.made", count=len(made))
    return len(made)
