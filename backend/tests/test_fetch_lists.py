"""The table reader of the list builder (devtools/fetch_lists.py), on small hand-made pages."""

import json
from pathlib import Path

from audium.devtools import fetch_lists as fl

GERMAN = """
<table class="wikitable"><tbody>
<tr><th>Zeitraum</th><th>Wo.ges.</th><th>Interpret</th><th>Titel<br /><small>Autor(en)</small></th></tr>
<tr><th colspan="4">(Zeitraum, Wochen auf Platz eins)</th></tr>
<tr><td>10. Dezember 1984 – 6. Januar 1985<br /><span>4 Wochen</span></td><td>4</td>
    <td><a href="#">Duran Duran</a></td>
    <td><a href="#">The Wild Boys</a><br /><span style="font-size:smaller">Nick Rhodes, Simon Le Bon</span></td></tr>
<tr><td>7. Januar 1985</td><td>2</td><td>Band Aid</td><td>Do They Know It’s Christmas?<sup>[1]</sup></td></tr>
</tbody></table>
<table class="wikitable"><tbody>
<tr><th>Zeitraum</th><th>Interpret</th><th>Titel</th></tr>
<tr><td>1985</td><td>Duran Duran</td><td>Arena</td></tr>
</tbody></table>
"""

US = """
<table class="wikitable"><tbody>
<tr><td>The yellow background indicates ...</td></tr></tbody></table>
<table class="wikitable plainrowheaders"><tbody>
<tr><th>No.</th><th>Issue date</th><th>Song</th><th>Artist(s)</th><th>Ref.</th></tr>
<tr><td rowspan="2">561</td><td>January 5</td><td rowspan="2">"Like a Virgin"</td><td rowspan="2">Madonna</td><td>[1]</td></tr>
<tr><td>January 12</td><td>[3]</td></tr>
<tr><td>562</td><td>January 19</td><td>"Up &amp; Down" (위아래) †</td><td>EXID</td><td>[5]</td></tr>
</tbody></table>
"""

DECADES = """
<table class="wikitable"><tbody>
<tr><th>No.</th><th>Artist<sup>[nb 1]</sup></th><th>Single<sup>[nb 1]</sup></th><th>Record label</th></tr>
<tr><th colspan="4">1980</th></tr>
<tr><th>448</th><td>Pink Floyd</td><td>"Another Brick in the Wall (Part II)"</td><td>Harvest</td></tr>
<tr><th colspan="4">1981</th></tr>
<tr><th>470</th><td>John Lennon</td><td>"Imagine"</td><td>Apple</td></tr>
</tbody></table>
"""

AWARD = """
<table class="wikitable"><tbody>
<tr bgcolor="#bebebe"><th>Year<sup>[I]</sup></th><th>Song</th><th>Songwriter(s)</th><th>Artist(s)</th></tr>
<tr><td rowspan="3">1959<br /><sup>[25]</sup></td></tr>
<tr style="background:#FAEB86;"><td><b>"Volare"</b></td><td>Domenico Modugno</td><td>Domenico Modugno</td></tr>
<tr><td>"Gigi"</td><td>Frederick Loewe</td><td>Vic Damone</td></tr>
</tbody></table>
"""


def test_german_page_takes_the_title_without_its_authors_and_only_the_singles():
    rows = fl.entries(GERMAN)
    assert [(e.artist, e.title) for e in rows] == [
        ("Duran Duran", "The Wild Boys"),
        ("Band Aid", "Do They Know It’s Christmas?"),
    ]


def test_rowspans_repeat_a_song_that_stayed_on_top():
    rows = fl.entries(US)
    assert [(e.artist, e.title) for e in rows] == [
        ("Madonna", "Like a Virgin"),
        ("Madonna", "Like a Virgin"),
        ("EXID", "Up & Down"),
    ]
    listed = fl.unique([(e, 1985) for e in rows])
    assert [e["title"] for e in listed] == ["Like a Virgin", "Up & Down"]
    assert listed[0]["note"] == "1985"


def test_section_rows_give_the_year_on_a_page_per_decade():
    rows = fl.entries(DECADES)
    assert [(e.title, e.year) for e in rows] == [("Another Brick in the Wall (Part II)", 1980), ("Imagine", 1981)]


def test_award_pages_mark_the_winner_and_take_the_performer():
    rows = fl.entries(AWARD, first_table_only=False)
    winners = [(e.artist, e.title, e.year) for e in rows if e.winner]
    assert winners == [("Domenico Modugno", "Volare", 1959)]
    assert [e.artist for e in rows] == ["Domenico Modugno", "Vic Damone"]


def test_a_year_list_needs_nearly_all_of_its_songs():
    assert fl.year_min_found(12) == 9
    assert fl.year_min_found(4) == 4
    assert fl.year_min_found(6) == 5


def test_older_german_pages_list_the_singles_as_bullets():
    page = """<table><tbody><tr><th>Singles</th><th>Alben</th></tr><tr>
    <td width="50%"><ul><li><b><a href="#">Roy Orbison</a></b>: <i><a href="#">Oh, Pretty Woman</a></i>
    <ul><li>½ Monat</li></ul></li><li><b>Ronny</b>: <i>Kenn ein Land / Kleine Annabell</i></li></ul></td>
    <td width="50%"><ul><li><b>The Beatles</b>: <i>Beatles for Sale</i></li></ul></td></tr></tbody></table>"""
    assert [(e.artist, e.title) for e in fl.bullet_entries(page)] == [
        ("Roy Orbison", "Oh, Pretty Woman"),
        ("Ronny", "Kenn ein Land"),
    ]


def test_decade_label_keeps_the_century_at_its_turn():
    assert [fl.decade_label(d, "de") for d in (1900, 1970, 2000, 2010)] == ["1900er", "70er", "2000er", "2010er"]
    assert fl.decade_label(1900, "en") == "1900s"


class _OneYearWiki:
    """A Wikipedia with just the German number-one page of 1985, six singles long."""

    def existing(self, lang: str, titles: list[str]) -> dict[str, str]:
        return {t: t for t in titles if "1985" in t}

    def html(self, lang: str, title: str) -> str:
        rows = "".join(f"<tr><td>{i}. Januar 1985</td><td>Band {i}</td><td>Song {i}</td></tr>" for i in range(1, 7))
        return f'<table class="wikitable"><tbody><tr><th>Zeitraum</th><th>Interpret</th><th>Titel</th></tr>{rows}</tbody></table>'


def test_number_one_lists_are_called_short_no1_hits():
    germany = next(c for c in fl.COUNTRIES if c.code == "de")
    lists = fl.build_country(_OneYearWiki(), germany, lambda _msg: None)
    names = {x["id"]: (x["name"], x["name_en"]) for x in lists}
    assert names == {
        "nr1-de-1980s": ("Nr.1 Hits Deutschland: 80er", "No.1 Hits Germany: 1980s"),
        "nr1-de-1985": ("Nr.1 Hits Deutschland 1985", "No.1 Hits Germany 1985"),
    }


def test_the_shipped_number_one_lists_have_the_short_name():
    lists = Path(fl.__file__).parent.parent / "data" / "lists"
    for path in lists.glob("nr1-*.json"):
        raw = json.loads(path.read_text(encoding="utf-8"))
        assert raw["name"].startswith("Nr.1 Hits "), path.name
        assert raw["name_en"].startswith("No.1 Hits "), path.name
