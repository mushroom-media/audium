"""Seasons of the lists (analysis/charts.py): a list can have a time of the year in which it is
suggested on Discover. All days here are fixed; nothing depends on the real date."""

import json
from datetime import date

import pytest

from audium.analysis import charts, list_mixes

CHRISTMAS = charts.Season((11, 25), (12, 26))
NEW_YEAR = charts.Season((12, 20), (1, 6))  # runs over New Year


@pytest.mark.parametrize(
    ("day", "inside"),
    [
        (date(2026, 11, 24), False),  # the day before
        (date(2026, 11, 25), True),  # first day
        (date(2026, 12, 3), True),
        (date(2026, 12, 26), True),  # last day
        (date(2026, 12, 27), False),  # the day after
        (date(2027, 6, 1), False),
    ],
)
def test_season_within_a_year(day, inside):
    assert CHRISTMAS.contains(day) is inside


@pytest.mark.parametrize(
    ("day", "inside"),
    [
        (date(2026, 12, 19), False),
        (date(2026, 12, 20), True),
        (date(2026, 12, 31), True),
        (date(2027, 1, 1), True),
        (date(2027, 1, 6), True),
        (date(2027, 1, 7), False),
        (date(2027, 7, 1), False),
    ],
)
def test_season_over_new_year(day, inside):
    assert NEW_YEAR.contains(day) is inside


def test_season_of_a_single_day_and_of_february_29():
    assert charts.Season((12, 31), (12, 31)).contains(date(2026, 12, 31))
    assert not charts.Season((12, 31), (12, 31)).contains(date(2027, 1, 1))
    leap = charts.season_of({"season": {"from": "02-29", "to": "03-02"}})
    assert leap.contains(date(2028, 2, 29)) and leap.contains(date(2027, 3, 1))
    assert not leap.contains(date(2027, 2, 28))  # a year without Feb 29 starts on Mar 1


def test_season_of_reads_and_writes_month_and_day():
    season = charts.season_of({"season": {"from": "11-25", "to": "01-06"}})
    assert season == charts.Season((11, 25), (1, 6))
    assert season.out() == {"from": "11-25", "to": "01-06"}
    assert charts.season_of({}) is None
    assert charts.season_of({"season": None}) is None


@pytest.mark.parametrize(
    "season",
    [
        {"from": "11-31", "to": "12-26"},  # no such day
        {"from": "13-01", "to": "12-26"},
        {"from": "1-5", "to": "12-26"},
        {"from": "12-24"},
        "12-24",
    ],
)
def test_season_of_rejects_what_is_no_day(season):
    with pytest.raises((ValueError, KeyError)):
        charts.season_of({"season": season})


def _write(directory, list_id, **extra):
    entries = [{"artist": f"Artist {i}", "title": f"Song {i}"} for i in range(3)]
    (directory / f"{list_id}.json").write_text(
        json.dumps({"id": list_id, "name": list_id, "entries": entries, **extra})
    )


def test_load_keeps_the_season_and_lists_without_one_stay_as_they_were(tmp_path):
    _write(tmp_path, "christmas", season={"from": "11-25", "to": "12-26"})
    _write(tmp_path, "plain")
    _write(tmp_path, "broken-season", season={"from": "12-32", "to": "01-06"})
    loaded = {c.id: c for c in charts.load(tmp_path)}
    # A season that is no day of the year makes the file broken (logged), like other mistakes.
    assert set(loaded) == {"christmas", "plain"}
    assert loaded["christmas"].season == CHRISTMAS
    assert loaded["plain"].season is None
    assert charts.seasons(tmp_path) == {"chart:christmas": CHRISTMAS}


def test_the_shipped_lists_have_valid_seasons_or_none():
    files = sorted(charts.LISTS_DIR.glob("*.json"))
    assert len(charts.load()) == len(files)  # a broken season would leave a list out


def test_a_curated_list_with_a_season_gets_no_mix(tmp_path):
    _write(tmp_path, "mix-christmas", show_missing=False, season={"from": "11-01", "to": "12-27"})
    _write(tmp_path, "mix-calm", show_missing=False)
    assert [c.id for c in list_mixes.curated(charts.load(tmp_path))] == ["mix-calm"]
