//! Reads the music folders into the local database: tags, length and cover of every audio file.
//! Only what is new or changed since the last scan (size and modification time) is read again;
//! files that are gone leave the database. The folders are only ever read, never written.

use super::cover::Covers;
use lofty::file::FileType;
use lofty::picture::PictureType;
use lofty::prelude::*;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// What Android and the desktop WebViews play (as frontend/src/lib/playback.ts; the rest is left
/// out: without a server nothing converts it).
const AUDIO: &[&str] = &[
    "mp3", "flac", "m4a", "aac", "mp4", "ogg", "oga", "opus", "wav",
];
/// A picture in the album's folder, when the files have none of their own.
const FOLDER_COVERS: &[&str] = &[
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "folder.jpg",
    "folder.jpeg",
    "folder.png",
    "front.jpg",
    "front.png",
];

#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct Summary {
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    pub unchanged: usize,
    /// Files that could not be read (not audio after all, broken).
    pub failed: usize,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Why a folder cannot be added.
#[derive(Debug, PartialEq)]
pub enum AddError {
    /// Inside a folder that is there already, or around one: its files would be there twice.
    Overlaps(String),
    /// Inside or around the folder of the downloads from a server: those are no music of the
    /// device (they would be there twice, as downloads and as local tracks).
    Downloads(String),
    Db(String),
}

/// A folder of music: added once, scanned from then on. Not one inside or around another.
pub fn add_root(conn: &Connection, path: &Path) -> Result<i64, AddError> {
    add_root_apart_from(conn, path, None)
}

/// Like `add_root`, and not one that has the downloads' folder inside it or lies inside that.
pub fn add_root_apart_from(
    conn: &Connection,
    path: &Path,
    downloads: Option<&Path>,
) -> Result<i64, AddError> {
    let path = canonical(path);
    if let Some(dir) = downloads {
        let dir = canonical(dir);
        if path.starts_with(&dir) || dir.starts_with(&path) {
            return Err(AddError::Downloads(dir.to_string_lossy().into()));
        }
    }
    let db = |e: rusqlite::Error| AddError::Db(e.to_string());
    let others: Vec<String> = {
        let mut stmt = conn.prepare("SELECT path FROM roots").map_err(db)?;
        let rows = stmt.query_map([], |r| r.get(0)).map_err(db)?;
        rows.collect::<Result<_, _>>().map_err(db)?
    };
    for other in others {
        let o = Path::new(&other);
        if o != path && (path.starts_with(o) || o.starts_with(&path)) {
            return Err(AddError::Overlaps(other));
        }
    }
    insert_root(conn, &path).map_err(db)
}

/// The folder as the system names it, without the verbatim prefix (`\\?\`) that canonicalize adds on Windows
/// (shown to the user, and the asset protocol takes plain paths).
pub fn canonical(path: &Path) -> PathBuf {
    let full = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    match full.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
        Some(plain) if !plain.starts_with("UNC") => PathBuf::from(plain),
        _ => full,
    }
}

fn insert_root(conn: &Connection, path: &Path) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO roots (path, added_at) VALUES (?1, ?2) ON CONFLICT(path) DO NOTHING",
        params![path.to_string_lossy(), now_ms()],
    )?;
    conn.query_row(
        "SELECT id FROM roots WHERE path = ?1",
        [path.to_string_lossy()],
        |r| r.get(0),
    )
}

/// A folder no longer wanted: its tracks go, and with them albums and artists left empty. What
/// pointed at them is remembered (`remember`), for the folder coming back.
pub fn remove_root(conn: &Connection, id: i64) -> rusqlite::Result<()> {
    let tx = conn.unchecked_transaction()?;
    remember(&tx, id)?;
    tx.execute("DELETE FROM tracks WHERE root_id = ?1", [id])?;
    tx.execute("DELETE FROM roots WHERE id = ?1", [id])?;
    // Favorite albums and artists that leave now (the same test as `prune`), by their key.
    tx.execute_batch(
        "INSERT OR REPLACE INTO removed_favorites (kind, key, added_at)
         SELECT 'album', a.key, f.added_at FROM favorites f JOIN albums a ON a.id = f.item_id
         WHERE f.kind = 'album' AND a.id NOT IN (SELECT DISTINCT album_id FROM tracks);
         INSERT OR REPLACE INTO removed_favorites (kind, key, added_at)
         SELECT 'artist', ar.key, f.added_at FROM favorites f JOIN artists ar ON ar.id = f.item_id
         WHERE f.kind = 'artist' AND ar.id NOT IN (SELECT artist_id FROM tracks UNION
             SELECT artist_id FROM albums WHERE id IN (SELECT album_id FROM tracks));",
    )?;
    prune(&tx)?;
    tx.commit()
}

/// A folder is removed, maybe only for a while (moved on the device, added again): its tracks
/// that are in a playlist, a favorite or played are kept with those, by size, length and title.
/// `give_back` hands them to the same music when a scan finds it again.
fn remember(conn: &Connection, root: i64) -> rusqlite::Result<()> {
    let used: Vec<(i64, i64, i64, String, Option<i64>)> = {
        let mut stmt = conn.prepare(
            "SELECT t.id, t.size, t.duration_ms, t.title, f.added_at FROM tracks t
             LEFT JOIN favorites f ON f.kind = 'track' AND f.item_id = t.id
             WHERE t.root_id = ?1 AND (f.item_id IS NOT NULL
                 OR EXISTS (SELECT 1 FROM playlist_items WHERE track_id = t.id)
                 OR EXISTS (SELECT 1 FROM history WHERE track_id = t.id))",
        )?;
        let rows = stmt.query_map([root], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    let now = now_ms();
    for (id, size, duration_ms, title, favorite_at) in used {
        conn.execute(
            "INSERT INTO removed_tracks (size, duration_ms, title, favorite_at, removed_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![size, duration_ms, title, favorite_at, now],
        )?;
        let kept = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO removed_playlist_items (playlist_id, removed_id, position, added_at)
             SELECT playlist_id, ?2, position, added_at FROM playlist_items WHERE track_id = ?1",
            [id, kept],
        )?;
        conn.execute(
            "INSERT INTO removed_history (removed_id, played_at, listened_ms, context)
             SELECT ?2, played_at, listened_ms, context FROM history WHERE track_id = ?1",
            [id, kept],
        )?;
    }
    Ok(())
}

/// Tracks new in this scan that are music once removed with a folder: they get back its places
/// in playlists, its favorite and its plays (`remember`), and favorite albums and artists that
/// are there again are favorites again.
fn give_back(conn: &Connection, new_ids: &[i64]) -> rusqlite::Result<()> {
    let any: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM removed_tracks) OR EXISTS (SELECT 1 FROM removed_favorites)",
        [],
        |r| r.get(0),
    )?;
    if !any {
        return Ok(());
    }
    let mut playlists: HashSet<i64> = HashSet::new();
    for &id in new_ids {
        // Gone again already: a move found it (`relink_moved`).
        let Some((size, duration_ms, title)) = conn
            .query_row(
                "SELECT size, duration_ms, title FROM tracks WHERE id = ?1",
                [id],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()?
        else {
            continue;
        };
        let Some((kept, favorite_at)) = conn
            .query_row(
                "SELECT id, favorite_at FROM removed_tracks
                 WHERE size = ?1 AND duration_ms = ?2 AND title = ?3 ORDER BY id LIMIT 1",
                params![size, duration_ms, title],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?)),
            )
            .optional()?
        else {
            continue;
        };
        {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT playlist_id FROM removed_playlist_items WHERE removed_id = ?1",
            )?;
            for p in stmt.query_map([kept], |r| r.get(0))? {
                playlists.insert(p?);
            }
        }
        conn.execute(
            "INSERT INTO playlist_items (playlist_id, track_id, position, added_at)
             SELECT playlist_id, ?1, position, added_at FROM removed_playlist_items WHERE removed_id = ?2",
            [id, kept],
        )?;
        conn.execute(
            "INSERT INTO history (track_id, played_at, listened_ms, context)
             SELECT ?1, played_at, listened_ms, context FROM removed_history WHERE removed_id = ?2",
            [id, kept],
        )?;
        if let Some(at) = favorite_at {
            conn.execute(
                "INSERT OR IGNORE INTO favorites (kind, item_id, added_at) VALUES ('track', ?1, ?2)",
                [id, at],
            )?;
        }
        conn.execute("DELETE FROM removed_tracks WHERE id = ?1", [kept])?;
    }
    // A playlist that changed has a new version (as own.rs counts changes).
    let now = now_ms();
    for p in playlists {
        conn.execute(
            "UPDATE playlists SET version = version + 1, updated_at = ?2 WHERE id = ?1",
            [p, now],
        )?;
    }
    conn.execute_batch(
        "INSERT OR IGNORE INTO favorites (kind, item_id, added_at)
         SELECT 'album', a.id, rf.added_at FROM removed_favorites rf JOIN albums a ON a.key = rf.key
         WHERE rf.kind = 'album';
         INSERT OR IGNORE INTO favorites (kind, item_id, added_at)
         SELECT 'artist', ar.id, rf.added_at FROM removed_favorites rf JOIN artists ar ON ar.key = rf.key
         WHERE rf.kind = 'artist';
         DELETE FROM removed_favorites WHERE (kind = 'album' AND key IN (SELECT key FROM albums))
             OR (kind = 'artist' AND key IN (SELECT key FROM artists));",
    )
}

/// Written in batches of this many files: the library fills while the scan runs, and readers
/// (on connections of their own) see it.
const BATCH: usize = 300;

/// Scans every folder. `progress` hears the number of files looked at so far, now and then.
pub fn scan_all(
    conn: &Connection,
    covers: &Covers,
    mut progress: impl FnMut(usize),
) -> rusqlite::Result<Summary> {
    let roots: Vec<(i64, String)> = {
        let mut stmt = conn.prepare("SELECT id, path FROM roots ORDER BY id")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut summary = Summary::default();
    let mut seen_files = 0;
    // Across all folders, so a file moved from one to another is found: tracks whose file is
    // gone, and tracks new in this scan. Matched up at the end (`relink_moved`).
    let mut missing: Vec<i64> = Vec::new();
    let mut new_ids: Vec<i64> = Vec::new();
    for (root_id, root) in roots {
        let root = PathBuf::from(root);
        // A folder that is not there (a card taken out, a share not mounted) keeps its tracks.
        if !root.is_dir() {
            continue;
        }
        let known: HashMap<String, (i64, i64, i64)> = {
            let mut stmt =
                conn.prepare("SELECT path, id, size, mtime FROM tracks WHERE root_id = ?1")?;
            let rows = stmt.query_map([root_id], |r| {
                Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?)))
            })?;
            rows.collect::<Result<_, _>>()?
        };
        let mut seen = HashSet::new();
        // Folders that could not be read (no permission, a card taken out midway): what was known
        // below them stays, it is not gone.
        let mut unreadable: Vec<PathBuf> = Vec::new();
        let mut folder_covers: HashMap<PathBuf, Option<String>> = HashMap::new();
        conn.execute_batch("BEGIN")?;
        let mut stored = 0;
        let tx = conn;
        for entry in walkdir::WalkDir::new(&root).follow_links(true) {
            let entry = match entry {
                Ok(e) => e,
                Err(e) => {
                    unreadable.push(
                        e.path()
                            .map(Path::to_path_buf)
                            .unwrap_or_else(|| root.clone()),
                    );
                    continue;
                }
            };
            let path = entry.path();
            if !entry.file_type().is_file() || !is_audio(path) {
                continue;
            }
            seen_files += 1;
            if seen_files % 200 == 0 {
                progress(seen_files);
            }
            let key = path.to_string_lossy().to_string();
            seen.insert(key.clone());
            let Ok(meta) = entry.metadata() else { continue };
            let size = meta.len() as i64;
            // Milliseconds: a file tagged again within the same second, at the same size, counts too.
            let mtime = meta
                .modified()
                .ok()
                .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let before = known.get(&key);
            if matches!(before, Some(&(_, s, m)) if s == size && m == mtime) {
                summary.unchanged += 1;
                continue;
            }
            // Reached on another way too (a link): it belongs to the track that has it already.
            if before.is_none()
                && tx
                    .query_row("SELECT 1 FROM tracks WHERE path = ?1", [&key], |_| Ok(()))
                    .optional()?
                    .is_some()
            {
                continue;
            }
            let Some(tags) = read(path) else {
                summary.failed += 1;
                continue;
            };
            let cover = match &tags.picture {
                Some(bytes) => covers.store(bytes),
                None => {
                    let dir = path.parent().unwrap_or(Path::new("")).to_path_buf();
                    folder_covers
                        .entry(dir.clone())
                        .or_insert_with(|| folder_cover(&dir, covers))
                        .clone()
                }
            };
            let id = store(
                tx,
                root_id,
                &key,
                size,
                mtime,
                &tags,
                cover.as_deref(),
                before.map(|b| b.0),
            )?;
            if before.is_some() {
                summary.updated += 1;
            } else {
                summary.added += 1;
                new_ids.push(id);
            }
            stored += 1;
            if stored % BATCH == 0 {
                tx.execute_batch("COMMIT; BEGIN")?;
            }
        }
        // A folder that is empty now but had music (a share not mounted, its mount point is an
        // empty folder): nothing is gone. (Music deleted by hand leaves the folder with other
        // files, or the folder is removed in the app.)
        let looks_unmounted = seen.is_empty()
            && !known.is_empty()
            && std::fs::read_dir(&root)
                .map(|mut d| d.next().is_none())
                .unwrap_or(true);
        for (path, (id, _, _)) in &known {
            let under_unreadable = unreadable.iter().any(|d| Path::new(path).starts_with(d));
            if !looks_unmounted && !under_unreadable && !seen.contains(path) {
                missing.push(*id);
            }
        }
        tx.execute_batch("COMMIT")?;
    }
    conn.execute_batch("BEGIN")?;
    let moved = relink_moved(conn, &missing, &new_ids)?;
    for id in missing.iter().filter(|id| !moved.contains(id)) {
        conn.execute("DELETE FROM tracks WHERE id = ?1", [id])?;
    }
    prune(conn)?;
    give_back(conn, &new_ids)?;
    conn.execute_batch("COMMIT")?;
    // A moved file is the same track with a new place, not one gone and one new.
    summary.added -= moved.len();
    summary.updated += moved.len();
    summary.removed = missing.len() - moved.len();
    progress(seen_files);
    Ok(summary)
}

/// The columns a track takes from the file it was found in again after a move.
const FROM_FILE: &str = "root_id, path, size, mtime, title, artist_id, album_id, track_no, disc_no, year, genre, duration_ms, codec, bitrate, cover";

/// Files moved or renamed: a track whose file is gone and a new one with the same size, length
/// and title are the same music. The old track (with its playlists, favorites and plays) takes
/// the new file, the new track goes. Returns the old tracks that were found again.
fn relink_moved(
    conn: &Connection,
    missing: &[i64],
    new_ids: &[i64],
) -> rusqlite::Result<HashSet<i64>> {
    let mut moved = HashSet::new();
    if missing.is_empty() || new_ids.is_empty() {
        return Ok(moved);
    }
    let print = |id: i64| {
        conn.query_row(
            "SELECT size, duration_ms, title FROM tracks WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
    };
    let mut found: HashMap<(i64, i64, String), Vec<i64>> = HashMap::new();
    for &id in new_ids.iter().rev() {
        found.entry(print(id)?).or_default().push(id);
    }
    let update = format!(
        "UPDATE tracks SET ({FROM_FILE}) = ({}) WHERE id = ?16",
        (1..=15)
            .map(|i| format!("?{i}"))
            .collect::<Vec<_>>()
            .join(", ")
    );
    for &old in missing {
        let Some(new) = found.get_mut(&print(old)?).and_then(Vec::pop) else {
            continue;
        };
        let file: Vec<rusqlite::types::Value> = conn.query_row(
            &format!("SELECT {FROM_FILE} FROM tracks WHERE id = ?1"),
            [new],
            |r| (0..15).map(|i| r.get(i)).collect(),
        )?;
        // The new track first: the path is unique. It has nothing of its own yet.
        conn.execute("DELETE FROM tracks WHERE id = ?1", [new])?;
        conn.execute(
            &update,
            rusqlite::params_from_iter(
                file.into_iter()
                    .chain([rusqlite::types::Value::Integer(old)]),
            ),
        )?;
        moved.insert(old);
    }
    Ok(moved)
}

fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| AUDIO.contains(&e.to_ascii_lowercase().as_str()))
}

/// The tags of one file, as far as it has them.
#[derive(Debug, Default)]
pub struct Tags {
    pub title: String,
    pub artist: String,
    pub album_artist: Option<String>,
    pub album: String,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    pub codec: Option<&'static str>,
    pub bitrate: Option<u32>,
    pub picture: Option<Vec<u8>>,
}

fn read(path: &Path) -> Option<Tags> {
    let file = lofty::read_from_path(path).ok()?;
    let props = file.properties();
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut t = Tags {
        title: stem,
        duration_ms: props.duration().as_millis() as u64,
        bitrate: props.audio_bitrate(),
        codec: codec(&file),
        ..Default::default()
    };
    if let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) {
        let text = |v: Option<std::borrow::Cow<str>>| {
            v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
        };
        if let Some(title) = text(tag.title()) {
            t.title = title;
        }
        t.artist = text(tag.artist()).unwrap_or_default();
        t.album = text(tag.album()).unwrap_or_default();
        t.album_artist = tag
            .get_string(&ItemKey::AlbumArtist)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        t.track_no = tag.track();
        t.disc_no = tag.disk();
        t.year = year(tag);
        t.genre = text(tag.genre());
        t.picture = tag
            .pictures()
            .iter()
            .find(|p| p.pic_type() == PictureType::CoverFront)
            .or_else(|| tag.pictures().first())
            .map(|p| p.data().to_vec());
    }
    Some(t)
}

/// The year from whichever of the date tags the file has ("1999", "1999-05-01", ...).
fn year(tag: &lofty::tag::Tag) -> Option<u32> {
    [
        ItemKey::Year,
        ItemKey::RecordingDate,
        ItemKey::OriginalReleaseDate,
        ItemKey::ReleaseDate,
    ]
    .iter()
    .filter_map(|k| tag.get_string(k))
    .find_map(|s| s.trim().get(..4).and_then(|y| y.parse().ok()))
}

/// The codec names the server uses (frontend/src/lib/playback.ts).
fn codec(file: &lofty::file::TaggedFile) -> Option<&'static str> {
    Some(match file.file_type() {
        FileType::Mpeg => "mp3",
        FileType::Flac => "flac",
        FileType::Mp4 => "aac",
        FileType::Aac => "aac",
        FileType::Vorbis => "vorbis",
        FileType::Opus => "opus",
        FileType::Wav => "pcm",
        _ => return None,
    })
}

fn folder_cover(dir: &Path, covers: &Covers) -> Option<String> {
    let names: Vec<_> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .collect();
    for wanted in FOLDER_COVERS {
        if let Some(entry) = names
            .iter()
            .find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(wanted))
        {
            if let Ok(bytes) = std::fs::read(entry.path()) {
                if let Some(hash) = covers.store(&bytes) {
                    return Some(hash);
                }
            }
        }
    }
    None
}

fn key(s: &str) -> String {
    s.trim().to_lowercase()
}

fn artist_id(conn: &Connection, name: &str) -> rusqlite::Result<i64> {
    let name = if name.trim().is_empty() {
        "Unknown artist"
    } else {
        name.trim()
    };
    conn.execute(
        "INSERT INTO artists (name, key) VALUES (?1, ?2) ON CONFLICT(key) DO NOTHING",
        params![name, key(name)],
    )?;
    conn.query_row("SELECT id FROM artists WHERE key = ?1", [key(name)], |r| {
        r.get(0)
    })
}

#[allow(clippy::too_many_arguments)]
fn store(
    conn: &Connection,
    root_id: i64,
    path: &str,
    size: i64,
    mtime: i64,
    t: &Tags,
    cover: Option<&str>,
    existing: Option<i64>,
) -> rusqlite::Result<i64> {
    let artist = artist_id(conn, &t.artist)?;
    let album_artist = match &t.album_artist {
        Some(a) => artist_id(conn, a)?,
        None => artist,
    };
    let album_title = if t.album.is_empty() {
        "Unknown album"
    } else {
        &t.album
    };
    let album_key = format!("{}\u{1}{}", album_artist, key(album_title));
    conn.execute(
        "INSERT INTO albums (title, artist_id, key, year, cover, added_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(key) DO UPDATE SET year = coalesce(excluded.year, albums.year), cover = coalesce(albums.cover, excluded.cover)",
        params![album_title, album_artist, album_key, t.year, cover, now_ms()],
    )?;
    let album: i64 = conn.query_row("SELECT id FROM albums WHERE key = ?1", [&album_key], |r| {
        r.get(0)
    })?;
    let values = params![
        root_id,
        path,
        size,
        mtime,
        t.title,
        artist,
        album,
        t.track_no,
        t.disc_no,
        t.year,
        t.genre,
        t.duration_ms as i64,
        t.codec,
        t.bitrate,
        cover,
        now_ms()
    ];
    match existing {
        Some(id) => {
            conn.execute(
                "UPDATE tracks SET root_id=?1, path=?2, size=?3, mtime=?4, title=?5, artist_id=?6, album_id=?7, track_no=?8,
                 disc_no=?9, year=?10, genre=?11, duration_ms=?12, codec=?13, bitrate=?14, cover=?15 WHERE id = ?16",
                params![
                    root_id, path, size, mtime, t.title, artist, album, t.track_no, t.disc_no, t.year, t.genre,
                    t.duration_ms as i64, t.codec, t.bitrate, cover, id
                ],
            )?;
            Ok(id)
        }
        None => {
            conn.execute(
                "INSERT INTO tracks (root_id, path, size, mtime, title, artist_id, album_id, track_no, disc_no, year, genre,
                 duration_ms, codec, bitrate, cover, added_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",
                values,
            )?;
            Ok(conn.last_insert_rowid())
        }
    }
}

/// Albums and artists without tracks go; an album's cover follows its tracks.
fn prune(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "DELETE FROM albums WHERE id NOT IN (SELECT DISTINCT album_id FROM tracks);
         DELETE FROM artists WHERE id NOT IN (SELECT artist_id FROM tracks UNION SELECT artist_id FROM albums);
         UPDATE albums SET cover = (SELECT t.cover FROM tracks t WHERE t.album_id = albums.id AND t.cover IS NOT NULL
             ORDER BY t.disc_no, t.track_no LIMIT 1);",
    )
}

/// The number of tracks, for the status.
pub fn count(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("SELECT count(*) FROM tracks", [], |r| r.get(0))
}

#[allow(dead_code)]
pub fn track_path(conn: &Connection, id: i64) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT path FROM tracks WHERE id = ?1", [id], |r| r.get(0))
        .optional()
}
