"""Names of countries in German and English (data/countries.json, from the CLDR names), for the
playlists "Musik aus Schweden" (analysis/autoplaylists.py). The web UI has the names from the
browser (Intl.DisplayNames); the server has no such thing, so the names are a file next to the
flags."""

import json
from functools import cache
from pathlib import Path

NAMES_FILE = Path(__file__).resolve().parent.parent / "data" / "countries.json"

# "aus Schweden", but "aus den Vereinigten Staaten": the countries whose name takes an article.
_DE_FROM = {
    "US": "den Vereinigten Staaten",
    "GB": "dem Vereinigten Königreich",
    "NL": "den Niederlanden",
    "PH": "den Philippinen",
    "AE": "den Vereinigten Arabischen Emiraten",
    "CH": "der Schweiz",
    "TR": "der Türkei",
    "UA": "der Ukraine",
    "SK": "der Slowakei",
    "MN": "der Mongolei",
    "DO": "der Dominikanischen Republik",
    "CF": "der Zentralafrikanischen Republik",
    "CD": "der Demokratischen Republik Kongo",
    "CG": "der Republik Kongo",
    "KM": "den Komoren",
    "MV": "den Malediven",
    "SC": "den Seychellen",
    "BS": "den Bahamas",
    "MH": "den Marshallinseln",
    "SB": "den Salomonen",
    "CK": "den Cookinseln",
    "FO": "den Färöern",
    "KY": "den Kaimaninseln",
    "VG": "den Britischen Jungferninseln",
    "VI": "den Amerikanischen Jungferninseln",
    "FK": "den Falklandinseln",
    "MP": "den Nördlichen Marianen",
    "PS": "den Palästinensischen Autonomiegebieten",
    "NE": "dem Niger",
    "SD": "dem Sudan",
    "SS": "dem Südsudan",
    "LB": "dem Libanon",
    "YE": "dem Jemen",
    "IQ": "dem Irak",
    "IR": "dem Iran",
    "XK": "dem Kosovo",
    "TD": "dem Tschad",
    "SN": "dem Senegal",
    "OM": "dem Oman",
    "VA": "dem Vatikan",
    "CI": "der Elfenbeinküste",
}
# "from the United States": the ones with "the" in English.
_EN_THE = {
    "US", "GB", "NL", "PH", "AE", "BS", "GM", "MV", "SC", "KM", "MH", "SB", "CK", "FO", "KY", "VG", "VI", "FK",
    "MP", "DO", "CF", "CD", "CG", "NE", "SD", "SS", "YE", "VA", "TC",
}  # fmt: skip


@cache
def _names() -> dict[str, tuple[str, str]]:
    raw = json.loads(NAMES_FILE.read_text(encoding="utf-8"))
    return {code: (names[0], names[1]) for code, names in raw.items()}


def known(code: str) -> bool:
    return code.upper() in _names()


def name(code: str, lang: str) -> str | None:
    """The country's name ("Schweden" / "Sweden"), None for a code without one."""
    names = _names().get(code.upper())
    return None if names is None else names[1 if lang == "en" else 0]


def from_phrase(code: str, lang: str) -> str | None:
    """What follows "Musik aus" / "Music from": "Schweden" / "Sweden", "den Vereinigten Staaten" /
    "the United States"."""
    shown = name(code, lang)
    if shown is None:
        return None
    if lang == "en":
        return f"the {shown}" if code.upper() in _EN_THE else shown
    return _DE_FROM.get(code.upper(), shown)
