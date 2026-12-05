"""Drawing for the covers audium makes itself (chart_covers.py, auto_covers.py): a gradient in a
playlist's colour and its text on it, a small line on top (what kind of playlist) and the name
large. Pillow only, nothing fetched at run time; the same input always gives the same bytes.
"""

import colorsys
import functools

import numpy as np
from PIL import Image, ImageDraw, ImageFont

SIZE = 600
MARGIN = 44
WHITE = (255, 255, 255)
SOFT = (232, 232, 236)

# A bold font from the system if there is one (the image installs it); else Pillow's own, which
# has no umlauts.
FONT_PATHS = ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",)


@functools.lru_cache(maxsize=64)
def font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in FONT_PATHS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def stroke(size: int) -> int:
    # DejaVu Sans Bold is bold already; Pillow's own font has one weight: a stroke in the text's colour
    # makes it bold.
    return 0 if getattr(font(size), "path", None) else max(1, size // 26)


def width_of(text: str, size: int) -> float:
    return font(size).getlength(text) + 2 * stroke(size)


def fit(text: str, max_size: int, width: int) -> int:
    """The largest size up to max_size at which `text` fits into `width` on one line."""
    size = max_size
    while size > 14 and width_of(text, size) > width:
        size = int(size * 0.94)
    return size


def wrap(text: str, max_size: int, width: int, max_lines: int) -> tuple[list[str], int]:
    """The text in at most `max_lines` lines of `width`, as big as that allows (up to max_size)."""
    size = max_size
    while True:
        lines: list[str] = []
        for word in text.split():
            if lines and width_of(f"{lines[-1]} {word}", size) <= width:
                lines[-1] = f"{lines[-1]} {word}"
            else:
                lines.append(word)
        if size <= 14 or (len(lines) <= max_lines and all(width_of(line, size) <= width for line in lines)):
            return lines, size
        size = int(size * 0.94)


def rgb(hue: float, lightness: float, saturation: float) -> np.ndarray:
    return np.array(colorsys.hls_to_rgb(hue % 1, lightness, saturation)) * 255


def gradient(start: np.ndarray, end: np.ndarray, turn: float) -> Image.Image:
    """A linear gradient from `start` to `end`; `turn` (0 .. 1) sets its direction."""
    angle = np.pi / 4 + 2 * np.pi * turn
    ramp = np.linspace(-1, 1, SIZE)
    t = ramp[None, :] * np.cos(angle) + ramp[:, None] * np.sin(angle)
    t = ((t - t.min()) / (t.max() - t.min()))[..., None]
    pixels = start * (1 - t) + end * t
    return Image.fromarray(np.clip(pixels, 0, 255).astype(np.uint8), "RGB")


def background(hue: float, turn: float) -> Image.Image:
    """A diagonal gradient from the hue to a darker, slightly shifted one. Dark enough for white text."""
    return gradient(rgb(hue, 0.32, 0.55), rgb(hue + 0.06, 0.14, 0.6), turn)


Line = tuple[str, int, tuple[int, int, int]]  # text, size, colour


def text_lines(
    kicker: str | None, title: str, subtitle: str | None, *, big_title: bool, kicker_width: int
) -> tuple[list[Line], list[int]]:
    """The lines of a cover and the gap after each: the kicker small, the title large (one huge
    line for a number like "70er", else wrapped into up to three lines), the subtitle medium."""
    width = SIZE - 2 * MARGIN
    lines: list[Line] = []
    gaps: list[int] = []
    if kicker:
        lines.append((kicker, fit(kicker, 50 if big_title else 64, kicker_width), SOFT))
        gaps.append(18)
    if big_title:
        lines.append((title, fit(title, 230, width), WHITE))
        gaps.append(22)
    else:
        title_lines, size = wrap(title, 130, width, 3)
        lines += [(t, size, WHITE) for t in title_lines]
        gaps += [10] * (len(title_lines) - 1) + [22]
    if subtitle:
        lines.append((subtitle, fit(subtitle, 66, width), WHITE))
        gaps.append(22)
    return lines, gaps


def draw_text(img: Image.Image, lines: list[Line], gaps: list[int]) -> None:
    """The lines as one block, left-aligned, centred on the cover from top to bottom."""
    draw = ImageDraw.Draw(img)
    boxes = [font(size).getbbox(text, anchor="ls", stroke_width=stroke(size)) for text, size, _ in lines]
    heights = [-b[1] for b in boxes]
    total = sum(heights) + sum(gaps[:-1])
    y = max(MARGIN, (SIZE - total) // 2)
    for (text, size, color), height, gap in zip(lines, heights, gaps, strict=True):
        y += height
        draw.text(
            (MARGIN, y), text, font=font(size), fill=color, anchor="ls", stroke_width=stroke(size), stroke_fill=color
        )
        y += gap
