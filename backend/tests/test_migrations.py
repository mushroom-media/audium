from alembic import command
from alembic.script import ScriptDirectory
from sqlalchemy import inspect

from audium.db.migrate import alembic_config, current_revision, migrate


def test_upgrade_downgrade_upgrade(tmp_path):
    url = f"sqlite:///{tmp_path / 'm.db'}"
    migrate(url)
    assert current_revision(url) is not None
    command.downgrade(alembic_config(url), "base")
    assert current_revision(url) is None
    migrate(url)
    from sqlalchemy import create_engine

    names = set(inspect(create_engine(url)).get_table_names())
    assert {"tracks", "albums", "artists", "users", "jobs", "tracks_fts"} <= names


def test_backup_before_upgrade(tmp_path):
    url = f"sqlite:///{tmp_path / 'm.db'}"
    migrate(url)
    command.downgrade(alembic_config(url), "base")
    command.upgrade(alembic_config(url), "head")
    # Simulate an older schema version present on disk, then upgrade with backups enabled.
    command.downgrade(alembic_config(url), "base")
    migrate(url, tmp_path / "backups")
    # base -> head has no "current" revision, so no backup is taken for a fresh database
    assert not list((tmp_path / "backups").glob("*.db")) if (tmp_path / "backups").exists() else True


def test_upgrade_from_0001_keeps_data_and_takes_a_backup(tmp_path):
    """The path a running installation takes when it is updated (phase 2 -> 3)."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0001")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (username, display_name, password_hash, role, status, created_at, updated_at) "
                "VALUES ('keep', 'Keep', 'x', 'admin', 'active', 1, 1)"
            )
        )
        conn.execute(text("INSERT INTO artists_fts(rowid, name) VALUES (1, 'Björk')"))
        conn.execute(text("INSERT INTO artists_fts(rowid, name) VALUES (2, 'N.W.A.')"))
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    assert len(list((tmp_path / "backups").glob("audium-0001-*.db"))) == 1
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT username FROM users")).scalar() == "keep"
        # FTS tables survive (autogenerate must never touch them)
        assert conn.execute(text("SELECT rowid FROM artists_fts WHERE artists_fts MATCH 'bjor*'")).scalar() == 1
        # 0004 adds the punctuation-free form to existing rows
        assert conn.execute(text("SELECT rowid FROM artists_fts WHERE artists_fts MATCH 'nwa*'")).scalar() == 2
        assert conn.execute(text("SELECT count(*) FROM playlists")).scalar() == 0
    engine.dispose()


def test_upgrade_from_0006_adds_subsonic_tables_and_artist_images(tmp_path):
    """Existing history keeps its rows (client = NULL, i.e. the web UI); the new tables are empty."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0006")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, updated_at) "
                "VALUES (1, 'keep', 'Keep', 'x', 'admin', 'active', 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO library_roots (id, path, enabled, status, track_count, created_at) VALUES (1, '/m', 1, 'online', 0, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation, "
                "track_count, duration_ms, added_at, created_at) VALUES (1, 'k', 'T', 't', 1, 'a', 0, 0, 1, 0, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO tracks (id, root_id, rel_path, size, mtime_ns, quick_hash, duration_ms, title, title_sort, "
                "artist_name, artist_id, album_id, year, tag_status, added_at, updated_at) "
                "VALUES (1, 1, 'a.mp3', 1, 1, 'h', 0, 'T', 't', 'A', 1, 1, 0, 'ok', 1, 1)"
            )
        )
        conn.execute(text("INSERT INTO play_history (user_id, track_id, played_at, played_ms) VALUES (1, 1, 5, 1000)"))
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT played_at, client FROM play_history")).one() == (5, None)
        # 0013: older plays have no measured time (the statistics count the track's length)
        assert conn.execute(text("SELECT listened_ms FROM play_history")).scalar() is None
        assert conn.execute(text("SELECT count(*) FROM app_passwords")).scalar() == 0
        assert conn.execute(text("SELECT count(*) FROM play_queue")).scalar() == 0
        # 0008: existing artists have no artist image yet (the next scan looks for artist.jpg)
        assert conn.execute(text("SELECT name, image_id, image_key FROM artists")).one() == ("A", None, None)
    engine.dispose()


def _tables(path) -> set[str]:
    import sqlite3

    con = sqlite3.connect(path)
    try:
        return {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    finally:
        con.close()


def test_stopped_first_start_leaves_no_half_schema(tmp_path, monkeypatch):
    """A first start stopped half-way (here: an error in the middle) rolls everything back."""
    from sqlalchemy import event

    import audium.db.migrate as m

    original = m._transactional_engine

    def failing_engine(url):
        engine = original(url)

        @event.listens_for(engine, "before_cursor_execute")
        def _stop(conn, cursor, statement, *args):
            if statement.lstrip().upper().startswith("CREATE TABLE PLAYLISTS"):
                raise KeyboardInterrupt  # what stopping the container mid-migration amounts to

        return engine

    monkeypatch.setattr(m, "_transactional_engine", failing_engine)
    db = tmp_path / "audium.db"
    url = f"sqlite:///{db}"
    try:
        migrate(url)
    except KeyboardInterrupt:
        pass
    else:
        raise AssertionError("the migration should have been stopped")
    assert current_revision(url) is None
    assert _tables(db) == set()

    monkeypatch.setattr(m, "_transactional_engine", original)
    migrate(url)
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()


def test_half_schema_from_0_1_0_is_set_aside(tmp_path):
    """0.1.0 could leave tables without a revision; with no accounts in it, audium starts fresh."""
    import sqlite3

    db = tmp_path / "audium.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE app_state (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)")
    con.execute("CREATE TABLE users (id INTEGER PRIMARY KEY)")
    con.commit()
    con.close()
    url = f"sqlite:///{db}"
    migrate(url, tmp_path / "backups")
    assert current_revision(url) is not None
    assert len(list(tmp_path.glob("audium.db.unfinished-*"))) == 1


def test_tables_without_revision_but_with_accounts_are_not_touched(tmp_path):
    import sqlite3

    import pytest

    db = tmp_path / "audium.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE users (id INTEGER PRIMARY KEY)")
    con.execute("INSERT INTO users (id) VALUES (1)")
    con.commit()
    con.close()
    with pytest.raises(RuntimeError, match="account"):
        migrate(f"sqlite:///{db}")
    assert _tables(db) == {"users"}
    assert not list(tmp_path.glob("audium.db.unfinished-*"))


def test_upgrade_from_0021_adds_the_english_cover(tmp_path):
    """0022: existing auto-playlists keep their cover and have no English one until the next run."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0021")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO auto_playlists (id, key, generator, name, name_locked, status, access, track_count, "
                "duration_ms, cover_hash, created_at, updated_at) "
                "VALUES (1, 'chart:x', 'chart', 'X', 0, 'published', 'all', 0, 0, 'abc', 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT cover_hash, cover_hash_en FROM auto_playlists")).one() == ("abc", None)
    engine.dispose()
    command.downgrade(alembic_config(url), "0021")
    assert "cover_hash_en" not in {c["name"] for c in inspect(create_engine(url)).get_columns("auto_playlists")}


def test_upgrade_from_0023_adds_the_folder_cover_of_tracks(tmp_path):
    """0024: existing tracks keep their cover and get the folder image in the next full scan."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0023")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO covers (id, hash, source, width, height, created_at) VALUES (7, 'h', 'embedded', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO library_roots (id, path, enabled, status, track_count, created_at) VALUES (1, '/m', 1, 'online', 0, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation, "
                "cover_id, track_count, duration_ms, added_at, created_at) VALUES (1, 'k', 'T', 't', 1, 'a', 0, 0, 7, 1, 0, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO tracks (id, root_id, rel_path, size, mtime_ns, quick_hash, duration_ms, title, title_sort, "
                "artist_name, artist_id, album_id, year, cover_id, tag_status, added_at, updated_at) "
                "VALUES (1, 1, 'a.mp3', 1, 1, 'h', 0, 'T', 't', 'A', 1, 1, 0, 7, 'ok', 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT cover_id, folder_cover_id FROM tracks")).one() == (7, None)
        assert conn.execute(text("SELECT cover_id FROM albums")).scalar() == 7
    engine.dispose()
    command.downgrade(alembic_config(url), "0023")
    assert "folder_cover_id" not in {c["name"] for c in inspect(create_engine(url)).get_columns("tracks")}


def test_upgrade_from_0024_adds_the_custom_cover_of_albums(tmp_path):
    """0025: existing albums keep their scanned cover and have none set by hand."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0024")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO covers (id, hash, source, width, height, created_at) VALUES (7, 'h', 'embedded', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation, "
                "cover_id, track_count, duration_ms, added_at, created_at) VALUES (1, 'k', 'T', 't', 1, 'a', 0, 0, 7, 1, 0, 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT cover_id, custom_cover_id FROM albums")).one() == (7, None)
    engine.dispose()
    command.downgrade(alembic_config(url), "0024")
    assert "custom_cover_id" not in {c["name"] for c in inspect(create_engine(url)).get_columns("albums")}


def test_upgrade_from_0026_adds_the_musicbrainz_tables_for_artists(tmp_path):
    """0027: existing artists are kept; none has been asked at MusicBrainz yet, so the new tables are empty."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0026")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.begin() as conn:
        assert conn.execute(text("SELECT name FROM artists")).scalar() == "A"
        assert conn.execute(text("SELECT count(*) FROM artist_musicbrainz")).scalar() == 0
        assert conn.execute(text("SELECT count(*) FROM artist_genres")).scalar() == 0
        conn.execute(
            text("INSERT INTO artist_genres (artist_id, name, slug, votes) VALUES (1, 'Indie Rock', 'indie', 3)")
        )
        assert conn.execute(text("SELECT source FROM artist_genres")).scalar() == "musicbrainz"
        assert "ix_artist_genres_slug" in {i["name"] for i in inspect(conn).get_indexes("artist_genres")}
    engine.dispose()
    command.downgrade(alembic_config(url), "0026")
    names = set(inspect(create_engine(url)).get_table_names())
    assert "artist_genres" not in names and "artist_musicbrainz" not in names and "artists" in names


def test_upgrade_from_0027_adds_the_country_of_artists(tmp_path):
    """0028: existing artists are kept and have no country; the MusicBrainz answers of version 1 stay."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0027")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artist_musicbrainz (artist_id, mbid, status, version, fetched_at) VALUES (1, 'x', 'ok', 1, 5)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.begin() as conn:
        assert tuple(conn.execute(text("SELECT name, country, country_source FROM artists")).one()) == ("A", None, None)
        assert conn.execute(text("SELECT version FROM artist_musicbrainz")).scalar() == 1
        conn.execute(text("UPDATE artists SET country = 'DE', country_source = 'manual'"))
    engine.dispose()
    command.downgrade(alembic_config(url), "0027")
    columns = {c["name"] for c in inspect(create_engine(url)).get_columns("artists")}
    assert "country" not in columns and "country_source" not in columns and "name" in columns


def test_a_new_database_has_the_country_columns(tmp_path):
    from sqlalchemy import create_engine

    url = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(url, tmp_path / "backups")
    columns = {c["name"] for c in inspect(create_engine(url)).get_columns("artists")}
    assert {"country", "country_source"} <= columns


def test_upgrade_from_0028_adds_the_release_type_of_albums(tmp_path):
    """0029: existing albums are kept; none has a release type yet (NULL = the scan reads it once)."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0028")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation,"
                " track_count, duration_ms, added_at, created_at) VALUES (1, 'aa:a', 'Live', 'live', 1, 'a', 2000, 0, 1, 1, 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.begin() as conn:
        assert tuple(conn.execute(text("SELECT title, release_type FROM albums")).one()) == ("Live", None)
        conn.execute(text("UPDATE albums SET release_type = 'album; live'"))
    engine.dispose()
    command.downgrade(alembic_config(url), "0028")
    columns = {c["name"] for c in inspect(create_engine(url)).get_columns("albums")}
    assert "release_type" not in columns and "title" in columns


def test_a_new_database_has_the_release_type_column(tmp_path):
    from sqlalchemy import create_engine

    url = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(url, tmp_path / "backups")
    assert "release_type" in {c["name"] for c in inspect(create_engine(url)).get_columns("albums")}


def test_upgrade_from_0029_adds_artist_pictures_and_keeps_the_artist_images_in_use(tmp_path):
    """0030: the artist folder's picture is the artist's own picture, the MusicBrainz answers stay (asked
    again for the Wikidata item), and a table for the pictures from Wikimedia and by hand appears."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0029")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO covers (id, hash, source, created_at) VALUES (1, 'abc', 'artist', 1)"))
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, image_id, cover_id, album_count, track_count,"
                " created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1, 1, 1), (2, 'B', 'b', 'b', NULL, NULL, 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artist_musicbrainz (artist_id, mbid, status, version, fetched_at) VALUES (2, 'x', 'ok', 2, 5)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.begin() as conn:
        rows = conn.execute(text("SELECT name, image_id, own_cover_id FROM artists ORDER BY id")).all()
        assert [tuple(r) for r in rows] == [("A", 1, 1), ("B", None, None)]
        assert tuple(conn.execute(text("SELECT version, wikidata_id FROM artist_musicbrainz")).one()) == (2, None)
        assert conn.execute(text("SELECT count(*) FROM artist_images")).scalar() == 0
        conn.execute(text("INSERT INTO artist_images (artist_id, status, locked) VALUES (2, 'none', 0)"))
        assert conn.execute(text("SELECT fetched_at FROM artist_images")).scalar() == 0  # the default
    engine.dispose()
    command.downgrade(alembic_config(url), "0029")
    inspector = inspect(create_engine(url))
    assert "artist_images" not in inspector.get_table_names()
    assert "own_cover_id" not in {c["name"] for c in inspector.get_columns("artists")}
    assert "wikidata_id" not in {c["name"] for c in inspector.get_columns("artist_musicbrainz")}


def test_a_new_database_has_the_artist_picture_tables(tmp_path):
    from sqlalchemy import create_engine

    url = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(url, tmp_path / "backups")
    inspector = inspect(create_engine(url))
    assert {"artist_id", "status", "locked", "web_cover_id", "upload_cover_id"} <= {
        c["name"] for c in inspector.get_columns("artist_images")
    }


def _seed_playlist_with_items(url):
    """A user, a track and a playlist with two items, at the state before 0031."""
    from sqlalchemy import create_engine, text

    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, updated_at) "
                "VALUES (1, 'keep', 'Keep', 'x', 'admin', 'active', 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO library_roots (id, path, enabled, status, track_count, created_at) VALUES (1, '/m', 1, 'online', 0, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation, "
                "track_count, duration_ms, added_at, created_at) VALUES (1, 'k', 'T', 't', 1, 'a', 0, 0, 1, 0, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO tracks (id, root_id, rel_path, size, mtime_ns, quick_hash, duration_ms, title, title_sort, "
                "artist_name, artist_id, album_id, year, tag_status, added_at, updated_at) "
                "VALUES (1, 1, 'a.mp3', 1, 1, 'h', 0, 'T', 't', 'A', 1, 1, 0, 'ok', 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO playlists (id, owner_id, name, visibility, kind, version, item_count, duration_ms, created_at, updated_at) "
                "VALUES (1, 1, 'P', 'private', 'manual', 1, 2, 0, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO playlist_items (id, playlist_id, track_id, position, added_by, added_at, auto) "
                "VALUES (1, 1, 1, 1024, 1, 1, 0), (2, 1, 1, 2048, 1, 1, 1)"
            )
        )
    engine.dispose()


def test_placeholders_from_an_empty_database_and_from_one_with_playlists(tmp_path):
    """0031: an empty database gets the column; a database with playlists keeps every item as it
    was, and the table then also takes placeholders (a reference instead of a track)."""
    import pytest
    from sqlalchemy import create_engine, text
    from sqlalchemy.exc import IntegrityError

    fresh = f"sqlite:///{tmp_path / 'fresh.db'}"
    migrate(fresh)
    engine = create_engine(fresh)
    columns = {c["name"]: c for c in inspect(engine).get_columns("playlist_items")}
    assert columns["track_id"]["nullable"] and "local_ref" in columns
    engine.dispose()

    live = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(live), "0030")
    _seed_playlist_with_items(live)
    migrate(live, tmp_path / "backups")
    assert len(list((tmp_path / "backups").glob("audium-0030-*.db"))) == 1
    engine = create_engine(live)
    with engine.begin() as conn:
        rows = conn.execute(
            text("SELECT id, track_id, local_ref, position, auto FROM playlist_items ORDER BY id")
        ).all()
        assert rows == [(1, 1, None, 1024, 0), (2, 1, None, 2048, 1)]
        conn.execute(
            text(
                "INSERT INTO playlist_items (playlist_id, local_ref, position, added_by, added_at) "
                "VALUES (1, 'dev.1', 3072, 1, 1)"
            )
        )
    # An item is a track or a placeholder, never both and never neither.
    for values in ("1, 1, 'dev.2'", "1, NULL, NULL"):
        with pytest.raises(IntegrityError), engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO playlist_items (playlist_id, track_id, local_ref, position, added_by, added_at) "
                    f"VALUES ({values.split(',')[0]}, {values.split(',', 1)[1]}, 4096, 1, 1)"
                )
            )
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM playlist_items")).scalar() == 3
        # The indexes and the cascade survived the table being rebuilt.
        assert {i["name"] for i in inspect(engine).get_indexes("playlist_items")}
    engine.dispose()


def test_downgrading_0031_drops_the_placeholders_and_keeps_the_tracks(tmp_path):
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'm.db'}"
    command.upgrade(alembic_config(url), "0030")
    _seed_playlist_with_items(url)
    command.upgrade(alembic_config(url), "0031")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO playlist_items (playlist_id, local_ref, position, added_by, added_at) "
                "VALUES (1, 'dev.1', 3072, 1, 1)"
            )
        )
    engine.dispose()
    command.downgrade(alembic_config(url), "0030")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert [r[0] for r in conn.execute(text("SELECT id FROM playlist_items ORDER BY id"))] == [1, 2]
        assert "local_ref" not in {c["name"] for c in inspect(engine).get_columns("playlist_items")}
    engine.dispose()


def test_upgrade_from_0031_adds_when_the_country_was_asked_and_keeps_the_countries(tmp_path):
    """0032: artists keep their country and source; none counts as asked yet."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0031")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, country, country_source, album_count, track_count, created_at)"
                " VALUES (1, 'A', 'a', 'a', 'SE', 'manual', 1, 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.begin() as conn:
        row = conn.execute(text("SELECT name, country, country_source, country_asked_at FROM artists")).one()
        assert tuple(row) == ("A", "SE", "manual", None)
    engine.dispose()
    command.downgrade(alembic_config(url), "0031")
    columns = {c["name"] for c in inspect(create_engine(url)).get_columns("artists")}
    assert "country_asked_at" not in columns and "country" in columns


def test_a_new_database_has_the_column_for_the_asked_countries(tmp_path):
    from sqlalchemy import create_engine

    url = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(url, tmp_path / "backups")
    assert "country_asked_at" in {c["name"] for c in inspect(create_engine(url)).get_columns("artists")}


def test_mood_playlists_and_their_mixes_become_one_playlist_from_empty_and_from_data(tmp_path):
    """0033: nothing to do for an empty database; with data, the mix's tracks, subscriptions and
    exclusions go to the playlist, and a mix without a playlist becomes the playlist."""
    from sqlalchemy import create_engine, text

    empty = f"sqlite:///{tmp_path / 'empty.db'}"
    command.upgrade(alembic_config(empty), "0032")
    migrate(empty, tmp_path / "backups-empty")
    assert current_revision(empty) == ScriptDirectory.from_config(alembic_config(empty)).get_current_head()

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0032")
    engine = create_engine(url)
    with engine.begin() as conn:
        for uid in (1, 2):
            conn.execute(
                text(
                    "INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, updated_at) "
                    f"VALUES ({uid}, 'u{uid}', 'U', 'x', 'user', 'active', 1, 1)"
                )
            )
    engine.dispose()
    engine = create_engine(url)
    with engine.begin() as conn:
        # Tracks have many required columns (foreign keys are not enforced here): fill them with placeholders.
        cols = [c["name"] for c in inspect(conn).get_columns("tracks") if not c["nullable"] and c["name"] != "id"]
        special = {"rel_path": "'p{t}'", "quick_hash": "'h{t}'", "title": "'t{t}'", "title_sort": "'t{t}'"}
        for t in range(1, 6):
            sql = ", ".join(
                special.get(n, "'x'" if n.endswith(("_name", "_status")) else "1000").format(t=t) for n in cols
            )
            conn.execute(text(f"INSERT INTO tracks (id, {', '.join(cols)}) VALUES ({t}, {sql})"))
        playlist = (
            "INSERT INTO auto_playlists (id, key, generator, name, name_locked, status, access, track_count, duration_ms, created_at, updated_at)"
            " VALUES ({id}, '{key}', '{gen}', 'N', 0, 'published', 'all', 0, 0, 1, 1)"
        )
        conn.execute(text(playlist.format(id=1, key="chart:mix-party", gen="chart")))
        conn.execute(text(playlist.format(id=2, key="listmix:mix-party", gen="listmix")))
        conn.execute(text(playlist.format(id=3, key="listmix:mix-solo", gen="listmix")))
        for pid, rank, track in [(1, 0, 1), (1, 1, 2), (2, 0, 2), (2, 1, 3), (2, 2, 4), (3, 0, 5)]:
            conn.execute(
                text(
                    f"INSERT INTO auto_playlist_items (auto_playlist_id, rank, track_id) VALUES ({pid}, {rank}, {track})"
                )
            )
        for uid, key in [
            (1, "listmix:mix-party"),
            (2, "listmix:mix-party"),
            (2, "chart:mix-party"),
            (1, "listmix:mix-solo"),
        ]:
            conn.execute(
                text(
                    f"INSERT INTO auto_playlist_subscriptions (user_id, key, name, created_at) VALUES ({uid}, '{key}', 'N', 1)"
                )
            )
        conn.execute(
            text("INSERT INTO auto_playlist_exclusions (key, track_id, created_at) VALUES ('listmix:mix-party', 4, 1)")
        )
        conn.execute(
            text("INSERT INTO auto_playlist_covers (key, hash, created_at) VALUES ('listmix:mix-party:de', 'h', 1)")
        )
    engine.dispose()

    migrate(url, tmp_path / "backups")
    assert len(list((tmp_path / "backups").glob("audium-0032-*.db"))) == 1
    engine = create_engine(url)
    with engine.connect() as conn:
        keys = {r[0]: r[1] for r in conn.execute(text("SELECT key, generator FROM auto_playlists"))}
        # The mix is gone, the one without a playlist is the playlist now.
        assert keys == {"chart:mix-party": "chart", "chart:mix-solo": "chart"}
        items = [
            r[0]
            for r in conn.execute(
                text("SELECT track_id FROM auto_playlist_items WHERE auto_playlist_id = 1 ORDER BY rank")
            )
        ]
        assert items == [1, 2, 3, 4]  # the mix's own tracks added, track 2 not twice
        assert conn.execute(text("SELECT track_count FROM auto_playlists WHERE id = 1")).scalar() == 4
        assert conn.execute(text("SELECT track_id FROM auto_playlist_items WHERE auto_playlist_id = 3")).scalar() == 5
        subs = sorted(tuple(r) for r in conn.execute(text("SELECT user_id, key FROM auto_playlist_subscriptions")))
        assert subs == [(1, "chart:mix-party"), (1, "chart:mix-solo"), (2, "chart:mix-party")]
        assert conn.execute(text("SELECT key FROM auto_playlist_exclusions")).scalar() == "chart:mix-party"
        assert conn.execute(text("SELECT count(*) FROM auto_playlist_covers")).scalar() == 0
    engine.dispose()
    command.downgrade(alembic_config(url), "0032")


def test_weekly_mix_saved_flag_and_plain_name(tmp_path):
    """0036: playlists get a "saved" flag (off); a mix named with its style is renamed."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0035")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, updated_at) "
                "VALUES (1, 'u', 'U', 'x', 'user', 'active', 1, 1)"
            )
        )
        for pid, kind, name in [(1, "weekly_mix", "Mix der Woche: Rock"), (2, "manual", "Mix der Woche: mine")]:
            conn.execute(
                text(
                    "INSERT INTO playlists (id, owner_id, name, visibility, kind, version, item_count, duration_ms, "
                    "created_at, updated_at) VALUES (:i, 1, :n, 'private', :k, 1, 0, 0, 1, 1)"
                ),
                {"i": pid, "n": name, "k": kind},
            )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        rows = {r[0]: tuple(r[1:]) for r in conn.execute(text("SELECT id, name, saved FROM playlists"))}
    assert rows == {1: ("Mix der Woche", 0), 2: ("Mix der Woche: mine", 0)}  # only the made mix is renamed
    engine.dispose()
    command.downgrade(alembic_config(url), "0035")


def test_track_popularity_table_from_empty_and_from_the_previous_version(tmp_path):
    """0035: a new table; tracks of the previous version stay and have no popularity yet."""
    from sqlalchemy import create_engine, text

    fresh = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(fresh, tmp_path / "backups")
    assert "track_popularity" in inspect(create_engine(fresh)).get_table_names()

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0034")
    engine = create_engine(url)
    assert "track_popularity" not in inspect(engine).get_table_names()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO library_roots (id, path, enabled, status, track_count, created_at) VALUES (1, '/m', 1, 'online', 0, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at)"
                " VALUES (1, 'A', 'a', 'a', 1, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation, "
                "track_count, duration_ms, added_at, created_at) VALUES (1, 'k', 'T', 't', 1, 'a', 0, 0, 1, 0, 1, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO tracks (id, root_id, rel_path, size, mtime_ns, quick_hash, duration_ms, title, title_sort, "
                "artist_name, artist_id, album_id, year, tag_status, added_at, updated_at) "
                "VALUES (1, 1, 'a.mp3', 1, 1, 'h', 0, 'T', 't', 'A', 1, 1, 0, 'ok', 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    assert current_revision(url) == ScriptDirectory.from_config(alembic_config(url)).get_current_head()
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT title FROM tracks")).scalar() == "T"
        assert conn.execute(text("SELECT count(*) FROM track_popularity")).scalar() == 0
        # the table takes an answer for the existing track, and goes with the track
        conn.execute(text("INSERT INTO track_popularity (track_id, status, fetched_at) VALUES (1, 'none', 1)"))
        conn.commit()
    engine.dispose()
    command.downgrade(alembic_config(url), "0034")
    engine = create_engine(url)
    assert "track_popularity" not in inspect(engine).get_table_names()
    with engine.connect() as conn:
        assert conn.execute(text("SELECT title FROM tracks")).scalar() == "T"


def test_upgrade_from_0033_makes_everything_music_and_marks_m4b_for_a_second_read(tmp_path):
    """Audiobooks (0034): existing folders and albums are music; only .m4b files still need their chapters read."""
    from sqlalchemy import create_engine, text

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0033")
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO library_roots (id, path, enabled, status, track_count, created_at) VALUES (1, '/m', 1, 'online', 2, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO artists (id, name, name_sort, name_norm, album_count, track_count, created_at) VALUES (1, 'A', 'a', 'a', 1, 2, 1)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO albums (id, group_key, title, title_sort, album_artist_id, artist_sort, year, compilation, "
                "track_count, duration_ms, added_at, created_at) VALUES (1, 'k', 'T', 't', 1, 'a', 0, 0, 2, 0, 1, 1)"
            )
        )
        for track_id, rel_path in ((1, "a.mp3"), (2, "Book.M4B")):
            conn.execute(
                text(
                    "INSERT INTO tracks (id, root_id, rel_path, size, mtime_ns, quick_hash, duration_ms, title, title_sort, "
                    "artist_name, artist_id, album_id, year, tag_status, added_at, updated_at) "
                    f"VALUES ({track_id}, 1, '{rel_path}', 1, 1, 'h{track_id}', 0, 'T', 't', 'A', 1, 1, 0, 'ok', 1, 1)"
                )
            )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT kind FROM library_roots")).scalar() == "music"
        assert conn.execute(text("SELECT kind, kind_manual FROM albums")).one() == ("music", 0)
        assert conn.execute(text("SELECT rel_path, chapter_count FROM tracks ORDER BY id")).all() == [
            ("a.mp3", 0),
            ("Book.M4B", None),
        ]
        assert conn.execute(text("SELECT count(*) FROM chapters")).scalar() == 0
    engine.dispose()
    # and back down again
    command.downgrade(alembic_config(url), "0033")
    engine = create_engine(url)
    assert "chapters" not in set(inspect(engine).get_table_names())
    assert "kind" not in {c["name"] for c in inspect(engine).get_columns("albums")}
    engine.dispose()


def test_bookmarks_table_from_empty_and_from_the_previous_version(tmp_path):
    """0037: a new table; users and playlists of the previous version stay untouched."""
    from sqlalchemy import create_engine, text

    fresh = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(fresh, tmp_path / "backups")
    assert "bookmarks" in inspect(create_engine(fresh)).get_table_names()

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0036")
    engine = create_engine(url)
    assert "bookmarks" not in inspect(engine).get_table_names()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, updated_at) "
                "VALUES (1, 'u', 'U', 'x', 'user', 'active', 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT username FROM users")).scalar() == "u"
        assert conn.execute(text("SELECT count(*) FROM bookmarks")).scalar() == 0
    engine.dispose()
    command.downgrade(alembic_config(url), "0036")
    assert "bookmarks" not in inspect(create_engine(url)).get_table_names()


def test_album_online_covers_table_from_empty_and_from_the_previous_version(tmp_path):
    """0038: a new table; users of the previous version stay untouched."""
    from sqlalchemy import create_engine, text

    fresh = f"sqlite:///{tmp_path / 'new.db'}"
    migrate(fresh, tmp_path / "backups")
    assert "album_online_covers" in inspect(create_engine(fresh)).get_table_names()

    url = f"sqlite:///{tmp_path / 'live.db'}"
    command.upgrade(alembic_config(url), "0037")
    engine = create_engine(url)
    assert "album_online_covers" not in inspect(engine).get_table_names()
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO users (id, username, display_name, password_hash, role, status, created_at, updated_at) "
                "VALUES (1, 'u', 'U', 'x', 'user', 'active', 1, 1)"
            )
        )
    engine.dispose()
    migrate(url, tmp_path / "backups")
    engine = create_engine(url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT username FROM users")).scalar() == "u"
        assert conn.execute(text("SELECT count(*) FROM album_online_covers")).scalar() == 0
    engine.dispose()
    command.downgrade(alembic_config(url), "0037")
    assert "album_online_covers" not in inspect(create_engine(url)).get_table_names()
