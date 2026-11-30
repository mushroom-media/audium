"""gen-testlib only builds the quality gate's library into a data folder of its own."""

import pytest
from sqlalchemy import func, select

from audium import cli
from audium.db.schema import library_roots, tracks
from audium.devtools.gen_testlib import ForeignLibraryError, generate_db
from audium.util import now_ms


def _add_root(db, path: str) -> None:
    with db.write() as conn:
        conn.execute(library_roots.insert().values(path=path, enabled=True, status="online", created_at=now_ms()))


def _track_count(db) -> int:
    with db.read() as conn:
        return conn.execute(select(func.count()).select_from(tracks)).scalar()


def test_refuses_a_data_folder_with_another_library(settings, db):
    # A volume reused under the same name held an old dev library: the synthetic one landed on
    # top of it and the gate measured other values on unchanged code.
    _add_root(db, "/music/testlib")
    with pytest.raises(ForeignLibraryError, match="/music/testlib"):
        generate_db(settings, 50, seed=1)
    assert _track_count(db) == 0


def test_adds_to_a_library_it_made_itself(settings, db):
    # perf-local.sh adds the scenarios to a library made before: that must keep working.
    generate_db(settings, 50, seed=1)
    before = _track_count(db)
    generate_db(settings, 0, seed=1, scenarios=True)
    assert _track_count(db) > before


def test_cli_says_what_to_do(settings, db, monkeypatch, capsys):
    _add_root(db, "/music/main")
    monkeypatch.setattr(cli, "_settings", lambda: settings)
    with pytest.raises(SystemExit) as exit_:
        cli.main(["gen-testlib", "--mode", "db", "--tracks", "50"])
    assert exit_.value.code == 1
    err = capsys.readouterr().err
    assert "/music/main" in err and "new, empty data folder" in err
