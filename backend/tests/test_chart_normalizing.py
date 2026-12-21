"""How names are reduced for matching (analysis/charts.py): the fast paths give what the full path gives."""

import unicodedata

import pytest

from audium.analysis import charts


def slow_fold(s: str) -> str:
    """What _fold means, said the long way: decompose, drop combining characters, lower case."""
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c)).lower().replace("&", " and ").strip()


@pytest.mark.parametrize(
    "name",
    [
        "Plain Title",
        "  Rock & Roll  ",
        "Björk",
        "Mötley Crüe",
        "Beyoncé",
        "café",  # e + combining acute
        "ﬁnale",  # a ligature NFKD splits
        "Ｗｉｄｅ",  # full width letters
        "Åsa กิ ñandú",  # a Thai mark and others
        "Привет, мир",
        "日本語のタイトル",
        "",
    ],
)
def test_fold_is_what_the_long_way_gives(name):
    assert charts._fold(name) == slow_fold(name)


def test_combining_characters_are_found_by_range():
    marks = [chr(i) for i in range(0x20000) if unicodedata.combining(chr(i))]
    pattern = charts._combining()
    assert marks and all(pattern.fullmatch(m) for m in marks)
    assert pattern.sub("", "e\u0301 and \u00e9") == "e and \u00e9"  # a precomposed é is no combining mark


@pytest.mark.parametrize(
    "title, expected",
    [
        ("Song (Remastered 2009)", "song"),
        ("Song [Live]", "song"),
        ("Song - 2011 Remaster", "song"),
        ("Song feat. Someone", "song"),
        ("Song ft. Someone", "song"),
        ("Song featuring Someone", "song"),
        ("Half-Life", "halflife"),
        ("The Wall", "wall"),
        ("(Parenthesis Only)", "parenthesisonly"),
        ("Café del Mar", "cafedelmar"),
    ],
)
def test_titles_lose_what_does_not_name_the_song(title, expected):
    assert charts.norm_title(title) == expected


def test_artists_keep_the_whole_credit_and_the_first_name():
    assert charts.norm_artist("Mötley Crüe") == ("motleycrue", "motleycrue")
    assert charts.norm_artist("Jay-Z feat. Beyoncé") == ("jayz", "jayz")
    assert charts.norm_artist("Simon & Garfunkel") == ("simonandgarfunkel", "simon")
    assert charts.norm_artist("Guts, Patrice") == ("gutspatrice", "guts")
