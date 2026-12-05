"""The CSV importer for list files (devtools/import_list_csv.py) and the lists shipped with audium."""

import json

import pytest

from audium.analysis import charts
from audium.devtools import import_list_csv as imp

EXPORT = (
    "﻿"
    '"Track URI","Track Name","Artist Name(s)","Added By"\n'
    '"spotify:track:1","Smells Like Teen Spirit","Nirvana","spotify:user:someone"\n'
    '"spotify:track:2","Want It Back (feat. Patrice)","Guts, Patrice","spotify:user:someone"\n'
    '"spotify:track:3","Smells Like Teen Spirit - 2021 Remaster","Nirvana","spotify:user:someone"\n'
    '"spotify:track:4","","Nobody","spotify:user:someone"\n'
)


def test_keeps_artist_and_title_in_order_without_repeats():
    assert imp.read_entries(EXPORT) == [
        {"artist": "Nirvana", "title": "Smells Like Teen Spirit", "mbid": None, "note": None},
        {"artist": "Guts, Patrice", "title": "Want It Back (feat. Patrice)", "mbid": None, "note": None},
    ]


def test_other_column_names():
    assert imp.read_entries("Interpret,Titel\nNena,99 Luftballons\n")[0]["title"] == "99 Luftballons"


def test_byte_order_mark_before_a_used_column():
    assert imp.read_entries("﻿Track Name,Artist Name(s)\nCreep,Radiohead\n")[0]["artist"] == "Radiohead"


def test_semicolons_from_german_excel():
    (entry,) = imp.read_entries("Interpret;Titel\nNena;99 Luftballons\n")
    assert (entry["artist"], entry["title"]) == ("Nena", "99 Luftballons")


def test_id_must_be_a_plain_name(tmp_path):
    with pytest.raises(SystemExit):
        imp.main(["x.csv", "--id", "../x", "--name", "X", "--name-en", "X", "--out", str(tmp_path)])
    assert not list(tmp_path.parent.glob("x.json"))


def test_missing_columns_say_what_was_found():
    with pytest.raises(ValueError, match="found: a, b"):
        imp.read_entries("a,b\n1,2\n")


def test_writes_a_list_file_that_loads(tmp_path):
    src = tmp_path / "export.csv"
    src.write_text(EXPORT, encoding="utf-8")
    out = tmp_path / "lists"
    argv = [str(src), "--id", "mix-test", "--name", "Test", "--name-en", "Test", "--min-found", "1", "--out", str(out)]
    assert imp.main(argv) == 0
    raw = json.loads((out / "mix-test.json").read_text(encoding="utf-8"))
    assert "someone" not in json.dumps(raw)  # nothing but artist and title from the export
    (chart,) = charts.load(out)
    assert (chart.id, chart.min_found, len(chart.entries)) == ("mix-test", 1, 2)
    assert raw["show_missing"] is False and chart.show_missing is False  # a mix: only what one has


def test_show_missing_can_be_asked_for(tmp_path):
    src = tmp_path / "export.csv"
    src.write_text(EXPORT, encoding="utf-8")
    imp.main([str(src), "--id", "top", "--name", "T", "--name-en", "T", "--show-missing", "--out", str(tmp_path / "l")])
    assert charts.load(tmp_path / "l")[0].show_missing is True


def test_without_min_found_the_default_applies(tmp_path):
    src = tmp_path / "export.csv"
    src.write_text(EXPORT, encoding="utf-8")
    imp.main([str(src), "--id", "mix-default", "--name", "T", "--name-en", "T", "--out", str(tmp_path / "l")])
    raw = json.loads((tmp_path / "l" / "mix-default.json").read_text(encoding="utf-8"))
    assert "min_found" not in raw
    assert charts.load(tmp_path / "l")[0].min_found == 2  # the whole list, as it is shorter than the minimum


def test_empty_export_is_refused(tmp_path):
    src = tmp_path / "empty.csv"
    src.write_text('"Track Name","Artist Name(s)"\n', encoding="utf-8")
    with pytest.raises(ValueError, match="no tracks"):
        imp.main([str(src), "--id", "x", "--name", "X", "--name-en", "X", "--out", str(tmp_path)])


def test_every_shipped_list_loads():
    files = sorted(charts.LISTS_DIR.glob("*.json"))
    loaded = charts.load()
    assert [c.id for c in loaded] == [f.stem for f in files]  # none broken, id = file name
    for chart in loaded:
        assert chart.entries and chart.name and chart.name_en, chart.id
        # Mixes list only what one has; charts, awards and Eurovision keep their gaps.
        assert chart.show_missing is not chart.id.startswith("mix-"), chart.id
