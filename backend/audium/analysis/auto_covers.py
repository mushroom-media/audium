"""A cover of its own for every playlist audium makes (except the charts, chart_covers.py): its name
in the user's language on a gradient, a small line on top that says what kind of playlist it is
("Stimmung", "Mix", "Jahrzehnt" ...), and a motif per kind, so a mood, a mix or a decade can be
told apart at a glance. Within a kind the covers differ by colour and text.

| kind (Discover's groups)    | playlists                         | motif                          |
|-----------------------------|-----------------------------------|--------------------------------|
| mood: Stimmung & Aktivität  | generator "rule"                  | a soft glow in the top corner  |
| mix: Mixe aus der Bibliothek| generator "cluster", "listmix"    | rings from the bottom corner   |
| sound: Klang-Mixe           | generator "sound" (not genres)    | waves across the bottom        |
| custom: Eigene Regeln       | generator "custom"                | a thin frame                   |
| genre / style               | family:, genre:, style:           | diagonal stripes; the colour   |
|                             |                                   | from the playlist's album covers|
| decade: Jahrzehnte          | decade:                           | the decade huge, a dot grid    |
| genre-decade                | genre-decade:                     | stripes and the decade large   |
| other (new kinds)           | anything else                     | none, a neutral grey-blue      |

The cover depends on the name and the design only, never on the tracks: it is kept under
"<playlist key>@<lang>:<fingerprint>" in auto_playlist_covers and made again only when the name or
DESIGN changes (or its files are gone). auto_playlists.cover_hash gets the German one,
cover_hash_en the English one; services/auto.py hands out the one in the user's language, so the
web player, the apps and Subsonic apps show it without knowing about it.
"""

import colorsys
import io
import re
import zlib
from collections.abc import Iterable
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from sqlalchemy import Connection, delete, select, update

from audium.analysis import chart_covers
from audium.analysis.cover_text import MARGIN, SIZE, background, draw_text, gradient, rgb, text_lines
from audium.db.dialect import insert_for
from audium.db.engine import Database
from audium.db.schema import auto_playlist_covers, auto_playlist_items, auto_playlists, covers, tracks
from audium.i18n import LANGS, tr
from audium.logging import get_logger
from audium.scanner.covers import CoverStore, dominant_color
from audium.util import now_ms

log = get_logger(__name__)

DESIGN = 1  # raise when a look changes: every cover made here is made again

_KICKERS = {
    "mood": "Stimmung",
    "mix": "Mix",
    "sound": "Klang-Mix",
    "custom": "Eigene Regel",
    "genre": "Genre",
    "style": "Stil",
    "decade": "Jahrzehnt",
    "genre-decade": "Genre & Jahrzehnt",
    "other": "Playlist",
}
_GENRE_KINDS = ("genre", "style", "genre-decade")
_COVER_SCAN = 60  # items looked at for the album covers a genre's colour comes from
_DECADE = re.compile(r"(\d{4})")


def kind_of(key: str, generator: str) -> str | None:
    """The kind of an auto-playlist's cover; None for the charts (chart_covers.py)."""
    if chart_covers.is_chart_key(key) or generator == "chart":
        return None
    if key.startswith("genre-decade:"):
        return "genre-decade"
    if key.startswith(("genre:", "family:")):
        return "genre"
    if key.startswith("style:"):
        return "style"
    if key.startswith("decade:"):
        return "decade"
    return {"rule": "mood", "cluster": "mix", "listmix": "mix", "sound": "sound", "custom": "custom"}.get(
        generator, "other"
    )


@dataclass(frozen=True)
class Spec:
    kind: str
    kicker: str
    title: str
    decade: str | None  # "80er" / "80s" for the decade kinds, drawn huge
    genre: str | None = None  # genre & decade: the genre, under the decade


def _decade_short(key: str) -> str | None:
    """ "80" for decade:1980; a turn of the century keeps it ("2000")."""
    m = _DECADE.search(key)
    if not m:
        return None
    year = int(m.group(1))
    return str(year) if year % 100 == 0 else f"{year % 100:02d}"


def spec(key: str, generator: str, name: str, lang: str) -> Spec | None:
    kind = kind_of(key, generator)
    if kind is None:
        return None
    name = name.strip()
    short = _decade_short(key) if kind in ("decade", "genre-decade") else None
    decade = tr(lang, "{d}er", d=short) if short else None
    genre = None
    if kind == "genre-decade" and short:
        # "Rock der 90er" / "Rock of the 90s" (autoplaylists.py): the name without its decade part
        # (in either language: without an English name the German one stands in)
        suffixes = {tr(other, "{name} der {d}er", name="", d=short) for other in LANGS}
        genre = next((name[: -len(sfx)].strip() for sfx in suffixes if name.endswith(sfx)), name)
    return Spec(kind=kind, kicker=tr(lang, _KICKERS[kind]), title=name, decade=decade, genre=genre)


def fingerprint(s: Spec) -> str:
    raw = "|".join(str(v) for v in (DESIGN, s.kind, s.kicker, s.title, s.decade, s.genre))
    return f"{zlib.crc32(raw.encode()):08x}"


def _hue(key: str) -> float:
    return (zlib.crc32(key.encode()) % 360) / 360


# --- drawing -------------------------------------------------------------------------------


def _overlay(img: Image.Image, draw_fn, blur: float = 0) -> Image.Image:
    """Draws `draw_fn(draw)` in white on a transparent layer and lays it over `img`."""
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(layer))
    if blur:
        layer = layer.filter(ImageFilter.GaussianBlur(blur))
    return Image.alpha_composite(img, layer)


def _glow(img: Image.Image) -> Image.Image:
    def draw(d):
        for r, a in ((230, 28), (160, 40), (95, 60)):
            d.ellipse((SIZE - 120 - r, 120 - r, SIZE - 120 + r, 120 + r), fill=(255, 255, 255, a))

    return _overlay(img, draw, blur=30)


def _rings(img: Image.Image) -> Image.Image:
    def draw(d):
        for i in range(1, 9):
            r = 70 * i
            d.ellipse((SIZE - r, SIZE - r, SIZE + r, SIZE + r), outline=(255, 255, 255, 46), width=10)

    return _overlay(img, draw)


def _waves(img: Image.Image) -> Image.Image:
    def draw(d):
        xs = np.arange(0, SIZE + 1, 4)
        for i in range(5):
            y0 = SIZE - 60 - i * 26
            amp, freq = 18 - i * 2, (2 + i * 0.6) * np.pi / SIZE
            pts = [(int(x), int(y0 + amp * np.sin(freq * x * 2 + i))) for x in xs]
            d.line(pts, fill=(255, 255, 255, 70 - i * 9), width=5, joint="curve")

    return _overlay(img, draw)


def _frame(img: Image.Image) -> Image.Image:
    def draw(d):
        inset = 22
        d.rounded_rectangle((inset, inset, SIZE - inset, SIZE - inset), 18, outline=(255, 255, 255, 120), width=4)

    return _overlay(img, draw)


def _stripes(img: Image.Image) -> Image.Image:
    def draw(d):
        for x in range(-SIZE, SIZE * 2, 56):
            d.line((x, SIZE, x + SIZE, 0), fill=(255, 255, 255, 22), width=22)

    return _overlay(img, draw)


def _dots(img: Image.Image) -> Image.Image:
    def draw(d):
        for y in range(30, SIZE, 40):
            for x in range(30, SIZE, 40):
                d.ellipse((x - 3, y - 3, x + 3, y + 3), fill=(255, 255, 255, 40))

    return _overlay(img, draw)


_MOTIFS = {
    "mood": _glow,
    "mix": _rings,
    "sound": _waves,
    "custom": _frame,
    "genre": _stripes,
    "style": _stripes,
    "decade": _dots,
    "genre-decade": _stripes,
}


def render(key: str, s: Spec, color: str | None = None) -> bytes:
    """The cover as PNG bytes. `color`: the main colour of a genre's album covers ("#rrggbb")."""
    if color:
        r, g, b = (int(color[i : i + 2], 16) / 255 for i in (1, 3, 5))
        hue = colorsys.rgb_to_hls(r, g, b)[0]
    else:
        hue = _hue(key)
    turn = (zlib.crc32(key.encode()) % 8) / 8
    if s.kind == "other":
        base = gradient(np.array([62, 70, 88]), np.array([24, 27, 36]), turn)  # neutral grey-blue
    elif s.kind == "decade":
        base = gradient(rgb(hue, 0.26, 0.45), rgb(hue + 0.5, 0.12, 0.4), turn)  # two far-apart hues
    else:
        base = background(hue, turn)
    img = base.convert("RGBA")
    motif = _MOTIFS.get(s.kind)
    if motif:
        img = motif(img)
    if s.decade and s.kind == "decade":
        lines, gaps = text_lines(s.kicker, s.decade, None, big_title=True, kicker_width=SIZE - 2 * MARGIN)
    elif s.decade:  # genre & decade: the decade large, the genre under it
        lines, gaps = text_lines(s.kicker, s.decade, s.genre, big_title=True, kicker_width=SIZE - 2 * MARGIN)
    else:
        lines, gaps = text_lines(s.kicker, s.title, None, big_title=False, kicker_width=SIZE - 2 * MARGIN)
    draw_text(img, lines, gaps)
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "PNG")
    return buf.getvalue()


# --- storing -------------------------------------------------------------------------------


def _rows(conn: Connection):
    return conn.execute(
        select(
            auto_playlists.c.id,
            auto_playlists.c.key,
            auto_playlists.c.generator,
            auto_playlists.c.name,
            auto_playlists.c.name_en,
        ).where(auto_playlists.c.status != "dismissed")
    ).all()


def _wanted(row) -> dict[str, tuple[str, Spec]]:
    """{lang: (cover key, spec)} of a playlist; empty for the charts."""
    out = {}
    for lang in LANGS:
        name = (row.name_en if lang == "en" else None) or row.name
        s = spec(row.key, row.generator, name, lang)
        if s is not None:
            out[lang] = (f"{row.key}@{lang}:{fingerprint(s)}", s)
    return out


def _saved(conn: Connection, keys: Iterable[str]) -> dict[str, str]:
    wanted = set(keys)
    rows = conn.execute(
        select(auto_playlist_covers.c.key, auto_playlist_covers.c.hash).where(auto_playlist_covers.c.key.contains("@"))
    )
    return {r.key: r.hash for r in rows if r.key in wanted}


def stored(conn: Connection, key: str) -> tuple[str | None, str | None]:
    """The stored (German, English) cover of a playlist, as far as made yet. An older one may be
    returned until refresh replaces it in the same generation."""
    rows = conn.execute(
        select(auto_playlist_covers.c.key, auto_playlist_covers.c.hash)
        .where(auto_playlist_covers.c.key.startswith(f"{key}@", autoescape=True))
        .order_by(auto_playlist_covers.c.created_at)
    )
    by_lang = {r.key[len(key) + 1 :].split(":", 1)[0]: r.hash for r in rows}
    return by_lang.get("de"), by_lang.get("en")


def _color(conn: Connection, playlist_id: int, store: CoverStore) -> str | None:
    """A genre's colour: the main colour of its first album covers (as the collage had it)."""
    digests: list[str] = []
    for digest in conn.execute(
        select(covers.c.hash)
        .select_from(auto_playlist_items)
        .join(tracks, tracks.c.id == auto_playlist_items.c.track_id)
        .join(covers, covers.c.id == tracks.c.cover_id)
        .where(auto_playlist_items.c.auto_playlist_id == playlist_id)
        .order_by(auto_playlist_items.c.rank)
        .limit(_COVER_SCAN)
    ).scalars():
        if digest not in digests:
            digests.append(digest)
            if len(digests) == 4:
                break
    images = []
    for digest in digests:
        try:
            with Image.open(store.path(digest, 64)) as img:
                images.append(img.convert("RGB").resize((32, 32)))
        except (OSError, ValueError, SyntaxError):
            continue
    if not images:
        return None
    sheet = Image.new("RGB", (32 * len(images), 32))
    for i, img in enumerate(images):
        sheet.paste(img, (32 * i, 0))
    return dominant_color(sheet) or None


Todo = tuple[str, str, Spec, str | None]  # cover key, playlist key, spec, colour


def _todo(conn: Connection, store: CoverStore) -> list[Todo]:
    """Covers still to make (only what is missing: a big library makes them once)."""
    rows = _rows(conn)
    wanted = {row.id: _wanted(row) for row in rows}
    saved = _saved(conn, (ck for w in wanted.values() for ck, _ in w.values()))
    todo: list[Todo] = []
    for row in rows:
        missing = [(ck, s) for ck, s in wanted[row.id].values() if not (saved.get(ck) and store.exists(saved[ck]))]
        if not missing:
            continue
        color = _color(conn, row.id, store) if missing[0][1].kind in _GENRE_KINDS else None
        todo += [(ck, row.key, s, color) for ck, s in missing]
    return todo


def _make(store: CoverStore, todo: Iterable[Todo]) -> dict[str, str]:
    made = {}
    for ck, key, s, color in todo:
        result = store.ingest(render(key, s, color))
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
        # The cover of an older name or design for the same playlist and language goes.
        stem = ck.rsplit(":", 1)[0] + ":"
        conn.execute(
            delete(auto_playlist_covers).where(
                auto_playlist_covers.c.key.startswith(stem, autoescape=True), auto_playlist_covers.c.key != ck
            )
        )


def _link(conn: Connection) -> None:
    """Every playlist shows its stored covers."""
    rows = _rows(conn)
    wanted = {row.id: _wanted(row) for row in rows}
    saved = _saved(conn, (ck for w in wanted.values() for ck, _ in w.values()))
    for row in rows:
        w = wanted[row.id]
        if not w:
            continue  # a chart: chart_covers.py
        de = saved.get(w["de"][0]) if "de" in w else None
        en = saved.get(w["en"][0]) if "en" in w else None
        if de is None:
            continue  # not made (yet): the first track's cover stays
        conn.execute(
            update(auto_playlists)
            .where(
                auto_playlists.c.id == row.id,
                auto_playlists.c.cover_hash.is_distinct_from(de) | auto_playlists.c.cover_hash_en.is_distinct_from(en),
            )
            .values(cover_hash=de, cover_hash_en=en)
        )


def _drop_collages(conn: Connection) -> None:
    """The genre collages of before (genre_covers, stored by bare playlist key) are not used any more."""
    conn.execute(
        delete(auto_playlist_covers).where(
            ~auto_playlist_covers.c.key.contains("@"), ~auto_playlist_covers.c.key.startswith("chart:")
        )
    )


def refresh(conn: Connection, store: CoverStore) -> int:
    """Make the missing covers and link them, in one transaction. Returns how many were made."""
    made = _make(store, _todo(conn, store))
    _save(conn, made)
    _drop_collages(conn)
    _link(conn)
    return len(made)


def refresh_in(db: Database, store: CoverStore) -> int:
    """Like refresh, but the images are made outside of any write transaction."""
    with db.read() as conn:
        todo = _todo(conn, store)
    made = _make(store, todo)
    with db.write() as conn:
        _save(conn, made)
        _drop_collages(conn)
        _link(conn)
    if made:
        log.info("auto_covers.made", count=len(made))
    return len(made)
