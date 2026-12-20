"""Wikidata and Wikimedia Commons: the freely licensed picture of an artist.

Used by services/artist_images.py, only while its connection is on. The artist is known for sure
before anything is asked here (MusicBrainz id, from the tags or confirmed by the library), and
MusicBrainz names its Wikidata item: this module only follows that item to its picture (property P18)
and takes the file from Commons with the name of its author and its licence, which have to be shown.
Nothing about the users and no artist name leaves the server, only ids and file names.

The answers of the net are data, never trusted: the picture must be a JPEG, PNG or WebP of at least
MIN_SIDE pixels on its short side under a free licence, and it is fetched only from upload.wikimedia.org.
"""

import html
import io
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

from PIL import Image, ImageOps

from audium.services.similar_artists import USER_AGENT, get_json

WIKIDATA_API = "https://www.wikidata.org/w/api.php"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
IMAGE_HOST = "upload.wikimedia.org"
MIN_SIDE = 300
THUMB_WIDTH = 1000  # the picture is asked for at this width at most: no 20 MB originals
MAX_IMAGE_BYTES = 10_000_000
JPEG_QUALITY = 90
# Where the face usually is in a portrait: the square is cut this far (of the spare height) from the top
PORTRAIT_TOP = 0.15
_TIMEOUT_S = 30
_MIMES = ("image/jpeg", "image/png", "image/webp")
_QID = re.compile(r"Q[1-9][0-9]*")
_TAGS = re.compile(r"<[^>]*>")
# CC BY, CC BY-SA, CC0 and public domain: free to keep and show with the credit. Anything else
# (GFDL alone, "fair use", unknown) is not taken.
_FREE = re.compile(
    r"^(CC[ -]BY([ -]SA)?([ -][0-9.]+)?( [A-Za-z]{2,3})?|CC0([ -][0-9.]+)?|Public domain|PD([ -].*)?)$", re.I
)


@dataclass
class CommonsFile:
    """A picture of Commons as far as audium uses it."""

    thumb_url: str
    width: int
    height: int
    author: str | None
    license: str
    license_url: str | None
    page_url: str


def wikidata_item(link: str) -> str | None:
    """ "Q42" from the url of a Wikidata item ("https://www.wikidata.org/wiki/Q42"), else None."""
    parts = urllib.parse.urlparse(link or "")
    if parts.scheme not in ("http", "https") or parts.hostname not in ("www.wikidata.org", "wikidata.org"):
        return None
    last = parts.path.rstrip("/").rsplit("/", 1)[-1]
    return last if _QID.fullmatch(last) else None


def image_name(data: object) -> str | None:
    """The file name of the picture (P18) in a `wbgetclaims` answer: the preferred one, else the
    first normal one; never a deprecated one."""
    claims = data.get("claims") if isinstance(data, dict) else None
    best: dict[str, str] = {}
    for c in (claims.get("P18") if isinstance(claims, dict) else None) or []:
        if not isinstance(c, dict) or c.get("rank") == "deprecated":
            continue
        value = ((c.get("mainsnak") or {}).get("datavalue") or {}).get("value")
        if isinstance(value, str) and value.strip():
            best.setdefault("preferred" if c.get("rank") == "preferred" else "normal", value.strip())
    return best.get("preferred") or best.get("normal")


def wikidata_image_name(item: str) -> str | None:
    if not _QID.fullmatch(item):
        return None
    return image_name(
        get_json(WIKIDATA_API, {"action": "wbgetclaims", "entity": item, "property": "P18", "format": "json"})
    )


def plain(text: object) -> str | None:
    """HTML of Commons' metadata as plain text ("<a href=..>Jane</a> &amp; Joe" is "Jane & Joe")."""
    if not isinstance(text, str):
        return None
    out = " ".join(html.unescape(_TAGS.sub("", text)).split())
    return out or None


def free_license(name: str | None) -> bool:
    return bool(name and _FREE.match(name.strip()))


def parse_commons(data: object) -> CommonsFile | None:
    """The picture in a Commons `imageinfo` answer, None if it is missing or may not be used: no
    JPEG/PNG/WebP, too small, no free licence."""
    pages = ((data.get("query") or {}).get("pages") or []) if isinstance(data, dict) else []
    page = pages[0] if pages and isinstance(pages[0], dict) else {}
    infos = page.get("imageinfo") or []
    info = infos[0] if infos and isinstance(infos[0], dict) else {}
    meta = info.get("extmetadata") if isinstance(info.get("extmetadata"), dict) else {}

    def meta_value(key: str) -> str | None:
        item = meta.get(key)
        return plain(item.get("value")) if isinstance(item, dict) else None

    width, height, thumb = info.get("width"), info.get("height"), info.get("thumburl")
    licence = meta_value("LicenseShortName")
    if (
        info.get("mime") not in _MIMES
        or not isinstance(width, int)
        or not isinstance(height, int)
        or min(width, height) < MIN_SIDE
        or not isinstance(thumb, str)
        or not _is_image_url(thumb)
        or not licence
        or not free_license(licence)
        or not isinstance(info.get("descriptionurl"), str)
    ):
        return None
    return CommonsFile(
        thumb_url=thumb,
        width=width,
        height=height,
        author=meta_value("Artist"),
        license=licence,
        license_url=_https_or_none(meta_value("LicenseUrl")),
        page_url=info["descriptionurl"],
    )


def commons_file(name: str) -> CommonsFile | None:
    return parse_commons(
        get_json(
            COMMONS_API,
            {
                "action": "query",
                "titles": "File:" + name,
                "prop": "imageinfo",
                "iiprop": "url|size|mime|extmetadata",
                "iiurlwidth": THUMB_WIDTH,
                "format": "json",
                "formatversion": 2,
            },
        )
    )


def _https_or_none(url: str | None) -> str | None:
    return url if url and url.startswith("https://") else None


def _is_image_url(url: str) -> bool:
    parts = urllib.parse.urlparse(url)
    return parts.scheme == "https" and parts.hostname == IMAGE_HOST


def download(url: str) -> bytes:
    """The picture's bytes. Only from upload.wikimedia.org, at most MAX_IMAGE_BYTES."""
    if not _is_image_url(url):
        raise ValueError("not a Wikimedia image address")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as resp:  # noqa: S310 - https, checked host
        data = resp.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError("image too big")
    return data


def square_jpeg(data: bytes) -> bytes | None:
    """The picture as a square JPEG: a portrait is cut from near the top (faces), a landscape in the
    middle. None when it is no usable image or too small."""
    try:
        with Image.open(io.BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img)
            if min(img.size) < MIN_SIDE:
                return None
            width, height = img.size
            side = min(width, height)
            left = (width - side) // 2
            top = int((height - side) * PORTRAIT_TOP)
            square = img.crop((left, top, left + side, top + side))
            if square.mode in ("RGBA", "LA", "P"):
                square = square.convert("RGBA")
                flat = Image.new("RGB", square.size, (255, 255, 255))
                flat.paste(square, mask=square.getchannel("A"))
                square = flat
            else:
                square = square.convert("RGB")
            out = io.BytesIO()
            square.save(out, "JPEG", quality=JPEG_QUALITY)
            return out.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError):
        return None
