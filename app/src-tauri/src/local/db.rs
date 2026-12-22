//! The app's own small database of the music on this device (SQLite, in the app's data folder).
//! Like the server's migrations, these only ever append: an installed app upgrades through all.

use rusqlite::Connection;
use std::path::Path;

/// One entry per schema version, never changed once released.
const MIGRATIONS: &[&str] = &[
    // 1: folders, artists, albums, tracks
    "CREATE TABLE roots (
        id INTEGER PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        added_at INTEGER NOT NULL
    );
    CREATE TABLE artists (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE
    );
    CREATE TABLE albums (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        artist_id INTEGER NOT NULL REFERENCES artists(id),
        key TEXT NOT NULL UNIQUE,
        year INTEGER,
        cover TEXT,
        added_at INTEGER NOT NULL
    );
    CREATE TABLE tracks (
        id INTEGER PRIMARY KEY,
        root_id INTEGER NOT NULL REFERENCES roots(id) ON DELETE CASCADE,
        path TEXT NOT NULL UNIQUE,
        size INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        title TEXT NOT NULL,
        artist_id INTEGER NOT NULL REFERENCES artists(id),
        album_id INTEGER NOT NULL REFERENCES albums(id),
        track_no INTEGER,
        disc_no INTEGER,
        year INTEGER,
        genre TEXT,
        duration_ms INTEGER NOT NULL,
        codec TEXT,
        bitrate INTEGER,
        cover TEXT,
        added_at INTEGER NOT NULL
    );
    CREATE INDEX tracks_album ON tracks(album_id, disc_no, track_no);
    CREATE INDEX tracks_artist ON tracks(artist_id);
    CREATE INDEX tracks_title ON tracks(title COLLATE NOCASE);
    CREATE INDEX albums_title ON albums(title COLLATE NOCASE);
    CREATE INDEX albums_artist ON albums(artist_id);",
    // 2: "recently added" tracks and albums without sorting all of them
    "CREATE INDEX tracks_added ON tracks(added_at);
    CREATE INDEX albums_added ON albums(added_at);",
    // 3: the device's own playlists, favorites and listening history (they stay on the device)
    "CREATE TABLE playlists (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE TABLE playlist_items (
        id INTEGER PRIMARY KEY,
        playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        position REAL NOT NULL,
        added_at INTEGER NOT NULL
    );
    CREATE INDEX playlist_items_order ON playlist_items(playlist_id, position);
    CREATE TABLE favorites (
        kind TEXT NOT NULL,
        item_id INTEGER NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (kind, item_id)
    );
    CREATE TABLE history (
        id INTEGER PRIMARY KEY,
        track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        played_at INTEGER NOT NULL,
        listened_ms INTEGER NOT NULL DEFAULT 0,
        context TEXT
    );
    CREATE INDEX history_played ON history(played_at);
    -- Deleting tracks (a folder removed, files gone) looks up their items and plays by these.
    CREATE INDEX playlist_items_track ON playlist_items(track_id);
    CREATE INDEX history_track ON history(track_id);
    -- Favorites point at tracks, albums or artists (no foreign key across the three): they go
    -- with what they point at, so a later track with the same id is not a favorite by mistake.
    CREATE TRIGGER favorites_track_gone AFTER DELETE ON tracks BEGIN
        DELETE FROM favorites WHERE kind = 'track' AND item_id = old.id;
    END;
    CREATE TRIGGER favorites_album_gone AFTER DELETE ON albums BEGIN
        DELETE FROM favorites WHERE kind = 'album' AND item_id = old.id;
    END;
    CREATE TRIGGER favorites_artist_gone AFTER DELETE ON artists BEGIN
        DELETE FROM favorites WHERE kind = 'artist' AND item_id = old.id;
    END;",
    // 4: downloads from audium servers, to play offline (downloads.rs). Apart from the device's
    // own library: keyed by the server and its track id, never mixed with local tracks.
    "CREATE TABLE download_sets (
        server TEXT NOT NULL,
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        meta TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (server, kind, ref)
    );
    CREATE TABLE download_set_tracks (
        server TEXT NOT NULL,
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        track_id INTEGER NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (server, kind, ref, track_id),
        FOREIGN KEY (server, kind, ref) REFERENCES download_sets (server, kind, ref) ON DELETE CASCADE
    );
    CREATE INDEX download_set_tracks_track ON download_set_tracks(server, track_id);
    CREATE TABLE downloads (
        server TEXT NOT NULL,
        track_id INTEGER NOT NULL,
        track TEXT NOT NULL,
        url TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued',
        file TEXT,
        bytes INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (server, track_id)
    );
    CREATE INDEX downloads_state ON downloads(state, added_at);",
    // 5: tracks of a folder removed in the app, with what pointed at them (scan.rs `remember`).
    // A later scan that finds the same music again (size, length, title) gives it back its places
    // in playlists, its favorite and its plays. Only tracks somebody used are kept.
    "CREATE TABLE removed_tracks (
        id INTEGER PRIMARY KEY,
        size INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        title TEXT NOT NULL,
        favorite_at INTEGER,
        removed_at INTEGER NOT NULL
    );
    CREATE INDEX removed_tracks_print ON removed_tracks(size, duration_ms, title);
    CREATE TABLE removed_playlist_items (
        playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        removed_id INTEGER NOT NULL REFERENCES removed_tracks(id) ON DELETE CASCADE,
        position REAL NOT NULL,
        added_at INTEGER NOT NULL
    );
    CREATE INDEX removed_playlist_items_track ON removed_playlist_items(removed_id);
    CREATE INDEX removed_playlist_items_playlist ON removed_playlist_items(playlist_id);
    CREATE TABLE removed_history (
        removed_id INTEGER NOT NULL REFERENCES removed_tracks(id) ON DELETE CASCADE,
        played_at INTEGER NOT NULL,
        listened_ms INTEGER NOT NULL,
        context TEXT
    );
    CREATE INDEX removed_history_track ON removed_history(removed_id);
    -- Favorite albums and artists, by their key: they get a new id when they come back.
    CREATE TABLE removed_favorites (
        kind TEXT NOT NULL,
        key TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (kind, key)
    );",
    // 6: covers set by hand (usercover.rs): an album's own picture, which wins over the one the
    // scan finds (the scan never touches this column), and a playlist's picture or built-in design.
    "ALTER TABLE albums ADD COLUMN custom_cover TEXT;
    ALTER TABLE playlists ADD COLUMN cover TEXT;
    ALTER TABLE playlists ADD COLUMN cover_preset INTEGER;",
    // 7: which tracks of the automatic downloads (downloads.rs, set kind `autodl`) were played, so
    // the weekly exchange replaces what was heard first. Apart from the sets, because a set is
    // rewritten whole whenever it is handed over again.
    "CREATE TABLE auto_heard (
        server TEXT NOT NULL,
        track_id INTEGER NOT NULL,
        heard_at INTEGER NOT NULL,
        PRIMARY KEY (server, track_id)
    );",
];

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    backup_before_migrating(path);
    let conn = Connection::open(path)?;
    prepare(conn)
}

/// A copy of the database next to it before a migration changes it (as the server keeps one in
/// data/backups): `library.db.v<old version>.bak`. Not for a new, empty one.
fn backup_before_migrating(path: &Path) {
    let Ok(conn) = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return;
    };
    let Ok(have) = conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)) else {
        return;
    };
    if have == 0 || have as usize >= MIGRATIONS.len() {
        return;
    }
    let _ = conn.execute(
        "VACUUM INTO ?1",
        [path
            .with_extension(format!("db.v{have}.bak"))
            .to_string_lossy()],
    );
}

fn prepare(mut conn: Connection) -> rusqlite::Result<Connection> {
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut conn)?;
    Ok(conn)
}

/// Brings the schema up to date, each step in a transaction of its own: a start cut off half-way
/// leaves no half-done migration.
fn migrate(conn: &mut Connection) -> rusqlite::Result<()> {
    let have: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(have as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_database_gets_the_whole_schema_and_opening_again_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("local.db");
        let conn = open(&path).unwrap();
        let v: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(v as usize, MIGRATIONS.len());
        conn.execute("INSERT INTO roots (path, added_at) VALUES ('/m', 1)", [])
            .unwrap();
        drop(conn);
        let conn = open(&path).unwrap();
        let n: i64 = conn
            .query_row("SELECT count(*) FROM roots", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn a_database_of_the_first_version_is_brought_up_to_date_with_its_data_and_a_copy() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
            conn.execute("INSERT INTO roots (path, added_at) VALUES ('/m', 1)", [])
                .unwrap();
        }
        let conn = open(&path).unwrap();
        let v: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(v as usize, MIGRATIONS.len());
        let roots: i64 = conn
            .query_row("SELECT count(*) FROM roots", [], |r| r.get(0))
            .unwrap();
        assert_eq!(roots, 1);
        // The later tables are there and work.
        conn.execute(
            "INSERT INTO playlists (name, created_at, updated_at) VALUES ('X', 1, 1)",
            [],
        )
        .unwrap();
        assert!(dir.path().join("library.db.v1.bak").exists());
    }

    #[test]
    fn covers_by_hand_arrive_on_a_database_with_data_without_touching_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.db");
        {
            let conn = Connection::open(&path).unwrap();
            for sql in &MIGRATIONS[..5] {
                conn.execute_batch(sql).unwrap();
            }
            conn.pragma_update(None, "user_version", 5).unwrap();
            conn.execute_batch(
                "INSERT INTO artists (id, name, key) VALUES (1, 'Anna', 'anna');
                 INSERT INTO albums (id, title, artist_id, key, cover, added_at) VALUES (1, 'Erstes', 1, 'k', 'abc', 1);
                 INSERT INTO playlists (id, name, created_at, updated_at) VALUES (1, 'Mix', 1, 1);",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        let row: (Option<String>, Option<String>, Option<String>, Option<i64>) = conn
            .query_row(
                "SELECT a.cover, a.custom_cover, p.cover, p.cover_preset FROM albums a, playlists p",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(row, (Some("abc".into()), None, None, None));
        assert!(dir.path().join("library.db.v5.bak").exists());
    }

    #[test]
    fn the_heard_automatic_downloads_arrive_on_a_database_with_downloads_without_touching_them() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.db");
        {
            let conn = Connection::open(&path).unwrap();
            for sql in &MIGRATIONS[..6] {
                conn.execute_batch(sql).unwrap();
            }
            conn.pragma_update(None, "user_version", 6).unwrap();
            conn.execute_batch(
                "INSERT INTO download_sets (server, kind, ref, meta, added_at) VALUES ('http://s', 'album', '1', '{}', 1);
                 INSERT INTO download_set_tracks (server, kind, ref, track_id, position) VALUES ('http://s', 'album', '1', 5, 0);
                 INSERT INTO downloads (server, track_id, track, url, added_at) VALUES ('http://s', 5, '{}', '/x', 1);",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        let tracks: i64 = conn
            .query_row("SELECT count(*) FROM downloads", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tracks, 1);
        conn.execute(
            "INSERT INTO auto_heard (server, track_id, heard_at) VALUES ('http://s', 5, 2)",
            [],
        )
        .unwrap();
        assert!(dir.path().join("library.db.v6.bak").exists());
    }
}
