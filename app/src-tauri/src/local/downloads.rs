//! Downloads from audium servers, to play offline (ticket "Apps: Titel, Alben und Playlists
//! herunterladen"). Another local source next to the device's own music (mod.rs): the same
//! database, its own tables (migration 4), keyed by the server and the server's track id.
//!
//! What is downloaded comes in sets: a track, an album, a playlist, a mix, the favorite songs.
//! A track's file stays while any set holds it. The frontend hands over a set with its tracks as
//! the server lists them (kept for the pages offline) and the stream to load (format and bitrate
//! for the chosen quality); a worker loads one file at a time and says how far it is (event
//! "download"). The app's token stays in memory only, never in the database.

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

use super::scan::now_ms;

pub struct Downloads {
    dir: PathBuf,
    db: PathBuf,
    /// The app's token per server, from the frontend (api.ts keeps it); none: not logged in.
    tokens: Mutex<HashMap<String, String>>,
    /// "Only over Wi-Fi" on a mobile network: the frontend says so (navigator.connection).
    paused: AtomicBool,
    wake: (Mutex<bool>, Condvar),
    /// How long to wait after a failed try, and with nothing to do (shorter in tests).
    pause: Duration,
    /// Ends the worker (tests).
    stopped: AtomicBool,
}

/// What happened to a file: the worker's report, also the event's payload.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Progress {
    pub server: String,
    pub track_id: i64,
    pub state: &'static str,
    pub received: u64,
    pub total: Option<u64>,
}

/// How loading one file ended.
#[derive(Debug, PartialEq)]
pub enum Outcome {
    Done,
    /// No answer, a broken connection, the server busy: again later, from where it stopped.
    Retry,
    /// The token is not valid any more (revoked app password): nothing more from this server.
    Unauthorized,
    /// The server does not have it (404, deleted): marked, not tried again.
    Failed(String),
}

fn err(e: impl ToString) -> String {
    e.to_string()
}

/// The folder of a server's files: a hash of its address, stable across versions.
fn server_dir(dir: &Path, server: &str) -> PathBuf {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in server.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    dir.join(format!("{h:016x}"))
}

/// The file's extension from what the server sent (backend/audium/services/streaming.py and the
/// conversions of media/transcode.py).
fn extension(content_type: &str) -> &'static str {
    match content_type.split(';').next().unwrap_or("").trim() {
        "audio/mpeg" | "audio/mp3" => "mp3",
        "audio/flac" | "audio/x-flac" => "flac",
        "audio/ogg" | "audio/opus" => "ogg",
        "audio/mp4" | "audio/x-m4a" => "m4a",
        "audio/aac" => "aac",
        "audio/wav" | "audio/x-wav" | "audio/wave" => "wav",
        "audio/aiff" | "audio/x-aiff" => "aiff",
        "audio/x-ms-wma" => "wma",
        "audio/x-ape" => "ape",
        "audio/x-wavpack" => "wv",
        "audio/webm" => "webm",
        "audio/x-matroska" => "mka",
        _ => "audio",
    }
}

#[cfg(test)]
#[test]
fn every_type_the_server_sends_gets_its_extension() {
    for (kind, ext) in [
        ("audio/mpeg", "mp3"),
        ("audio/flac", "flac"),
        ("audio/ogg", "ogg"),
        ("audio/mp4", "m4a"),
        ("audio/wav", "wav"),
        ("audio/aiff", "aiff"),
        ("audio/x-ms-wma", "wma"),
        ("audio/x-ape", "ape"),
        ("audio/x-wavpack", "wv"),
        ("audio/aac", "aac"),
        ("audio/webm", "webm"),
        ("audio/x-matroska", "mka"),
    ] {
        assert_eq!(extension(kind), ext, "{kind}");
    }
}

/// A set to download: its tracks (as the server lists them, with `id`) in their order, `stream`
/// the query of the stream to load ("format=raw", "format=opus&bitrate=128").
pub fn add_set(
    conn: &Connection,
    server: &str,
    kind: &str,
    reference: &str,
    meta: &Value,
    tracks: &[Value],
    stream: &str,
) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(err)?;
    let now = now_ms();
    tx.execute(
        "INSERT INTO download_sets (server, kind, ref, meta, added_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (server, kind, ref) DO UPDATE SET meta = excluded.meta",
        params![server, kind, reference, meta.to_string(), now],
    )
    .map_err(err)?;
    // The set as it is now: a playlist that lost a track lets it go (prune below).
    tx.execute(
        "DELETE FROM download_set_tracks WHERE server = ?1 AND kind = ?2 AND ref = ?3",
        params![server, kind, reference],
    )
    .map_err(err)?;
    for (position, track) in tracks.iter().enumerate() {
        let Some(id) = track.get("id").and_then(Value::as_i64) else {
            continue;
        };
        tx.execute(
            "INSERT OR IGNORE INTO download_set_tracks (server, kind, ref, track_id, position) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![server, kind, reference, id, position as i64],
        )
        .map_err(err)?;
        // A new track is queued; a known one keeps its file and gets the newer listing (a quality
        // changed meanwhile applies to new downloads only).
        tx.execute(
            "INSERT INTO downloads (server, track_id, track, url, added_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (server, track_id) DO UPDATE SET track = excluded.track,
                 -- Failed before (the server's share was away, say): downloading again tries again.
                 state = CASE WHEN state = 'failed' THEN 'queued' ELSE state END,
                 error = CASE WHEN state = 'failed' THEN NULL ELSE error END",
            params![server, id, track.to_string(), format!("/api/v1/tracks/{id}/stream?{}", track.get("stream").and_then(Value::as_str).unwrap_or(stream)), now],
        )
        .map_err(err)?;
    }
    tx.commit().map_err(err)
}

/// Takes a set away; tracks no other set holds go, with their files.
pub fn remove_set(
    conn: &Connection,
    dir: &Path,
    server: &str,
    kind: &str,
    reference: &str,
) -> Result<(), String> {
    conn.execute(
        "DELETE FROM download_sets WHERE server = ?1 AND kind = ?2 AND ref = ?3",
        params![server, kind, reference],
    )
    .map_err(err)?;
    prune(conn, dir)
}

/// Deletes the tracks no set holds any more, and their files.
pub fn prune(conn: &Connection, dir: &Path) -> Result<(), String> {
    let gone: Vec<(String, i64, Option<String>)> = {
        let mut stmt = conn
            .prepare(
                "SELECT d.server, d.track_id, d.file FROM downloads d WHERE NOT EXISTS (
                     SELECT 1 FROM download_set_tracks s WHERE s.server = d.server AND s.track_id = d.track_id)",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)?
    };
    for (server, id, file) in gone {
        if let Some(file) = file {
            let _ = fs::remove_file(dir.join(file));
        }
        let _ = fs::remove_file(part_file(dir, &server, id));
        conn.execute(
            "DELETE FROM downloads WHERE server = ?1 AND track_id = ?2",
            params![server, id],
        )
        .map_err(err)?;
    }
    // What was heard of a track that is gone (or went with its set) is forgotten with it.
    conn.execute(
        "DELETE FROM auto_heard WHERE NOT EXISTS (
             SELECT 1 FROM downloads d WHERE d.server = auto_heard.server AND d.track_id = auto_heard.track_id)",
        [],
    )
    .map_err(err)?;
    Ok(())
}

/// Everything of all servers: the sets, the tracks and the folder.
pub fn clear(conn: &Connection, dir: &Path) -> Result<(), String> {
    conn.execute_batch("DELETE FROM download_sets; DELETE FROM downloads; DELETE FROM auto_heard;")
        .map_err(err)?;
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(err)?;
    }
    Ok(())
}

/// What is downloaded of a server: per set how many of its tracks are done, per track its state,
/// and the space all downloads take.
pub fn state(conn: &Connection, server: &str) -> Result<Value, String> {
    let mut sets = vec![];
    {
        let mut stmt = conn
            .prepare(
                "SELECT s.kind, s.ref, count(t.track_id), count(CASE WHEN d.state = 'done' THEN 1 END),
                        count(CASE WHEN d.state = 'failed' THEN 1 END)
                 FROM download_sets s
                 LEFT JOIN download_set_tracks t ON t.server = s.server AND t.kind = s.kind AND t.ref = s.ref
                 LEFT JOIN downloads d ON d.server = t.server AND d.track_id = t.track_id
                 WHERE s.server = ?1 GROUP BY s.kind, s.ref ORDER BY s.added_at",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map([server], |r| {
                Ok(
                    json!({ "kind": r.get::<_, String>(0)?, "ref": r.get::<_, String>(1)?,
                    "tracks": r.get::<_, i64>(2)?, "done": r.get::<_, i64>(3)?, "failed": r.get::<_, i64>(4)? }),
                )
            })
            .map_err(err)?;
        for row in rows {
            sets.push(row.map_err(err)?);
        }
    }
    let mut tracks = serde_json::Map::new();
    {
        let mut stmt = conn
            .prepare("SELECT track_id, state FROM downloads WHERE server = ?1")
            .map_err(err)?;
        let rows = stmt
            .query_map([server], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(err)?;
        for row in rows {
            let (id, state) = row.map_err(err)?;
            tracks.insert(id.to_string(), Value::String(state));
        }
    }
    let bytes: i64 = conn
        .query_row("SELECT coalesce(sum(bytes), 0) FROM downloads", [], |r| {
            r.get(0)
        })
        .map_err(err)?;
    Ok(
        json!({ "sets": sets, "tracks": tracks, "bytes": bytes, "auto_bytes": auto_bytes(conn, server)? }),
    )
}

/// The set of the automatic downloads (Settings > Downloads): its kind and reference.
pub const AUTO_KIND: &str = "autodl";
pub const AUTO_REF: &str = "tracks";

/// The space the automatic downloads take: their files, not those another set holds as well (an
/// own download of the same track is the user's, it does not count against the space).
fn auto_bytes(conn: &Connection, server: &str) -> Result<i64, String> {
    conn.query_row(
        "SELECT coalesce(sum(d.bytes), 0) FROM downloads d
         JOIN download_set_tracks a ON a.server = d.server AND a.track_id = d.track_id
              AND a.kind = ?2 AND a.ref = ?3
         WHERE d.server = ?1 AND NOT EXISTS (
             SELECT 1 FROM download_set_tracks o WHERE o.server = d.server AND o.track_id = d.track_id
                 AND NOT (o.kind = ?2 AND o.ref = ?3))",
        params![server, AUTO_KIND, AUTO_REF],
        |r| r.get(0),
    )
    .map_err(err)
}

/// A track of the automatic downloads was played: the next exchange replaces it first. Tracks
/// that are not in the set are not noted.
pub fn mark_heard(conn: &Connection, server: &str, track_id: i64) -> Result<(), String> {
    conn.execute(
        "INSERT OR IGNORE INTO auto_heard (server, track_id, heard_at)
         SELECT ?1, ?2, ?3 WHERE EXISTS (
             SELECT 1 FROM download_set_tracks WHERE server = ?1 AND track_id = ?2 AND kind = ?4 AND ref = ?5)",
        params![server, track_id, now_ms(), AUTO_KIND, AUTO_REF],
    )
    .map_err(err)?;
    Ok(())
}

/// What the exchange of the automatic downloads needs: the tracks of the set in their order (as
/// the server listed them, with their state, the bytes on the device, whether they were heard
/// and whether another set holds them too) and every track id of the server that is downloaded,
/// whichever set holds it (the server must not suggest those again).
pub fn auto_state(conn: &Connection, server: &str) -> Result<Value, String> {
    let mut stmt = conn
        .prepare(
            "SELECT a.track_id, d.state, d.bytes, d.track,
                    EXISTS (SELECT 1 FROM auto_heard h WHERE h.server = a.server AND h.track_id = a.track_id),
                    EXISTS (SELECT 1 FROM download_set_tracks o WHERE o.server = a.server AND o.track_id = a.track_id
                            AND NOT (o.kind = a.kind AND o.ref = a.ref))
             FROM download_set_tracks a JOIN downloads d ON d.server = a.server AND d.track_id = a.track_id
             WHERE a.server = ?1 AND a.kind = ?2 AND a.ref = ?3 ORDER BY a.position",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map(params![server, AUTO_KIND, AUTO_REF], |r| {
            let track: Value = serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or(Value::Null);
            Ok(
                json!({ "id": r.get::<_, i64>(0)?, "state": r.get::<_, String>(1)?,
                "bytes": r.get::<_, i64>(2)?, "track": track,
                "heard": r.get::<_, bool>(4)?, "owned": r.get::<_, bool>(5)? }),
            )
        })
        .map_err(err)?;
    let auto: Vec<Value> = rows.collect::<Result<_, _>>().map_err(err)?;
    let known: Vec<i64> = conn
        .prepare("SELECT track_id FROM downloads WHERE server = ?1 ORDER BY track_id")
        .map_err(err)?
        .query_map([server], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    Ok(json!({ "tracks": auto, "known": known }))
}

fn part_file(dir: &Path, server: &str, id: i64) -> PathBuf {
    server_dir(dir, server).join(format!("{id}.part"))
}

/// The next file to load: the oldest queued one of a server the app has a token for.
fn next(conn: &Connection, servers: &[String]) -> Result<Option<(String, i64, String)>, String> {
    if servers.is_empty() {
        return Ok(None);
    }
    let marks = vec!["?"; servers.len()].join(",");
    conn.query_row(
        &format!(
            "SELECT server, track_id, url FROM downloads WHERE state = 'queued' AND server IN ({marks})
             ORDER BY added_at, track_id LIMIT 1"
        ),
        rusqlite::params_from_iter(servers),
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .optional()
    .map_err(err)
}

/// One file to load: the track of a server, the stream's path, the app's token for it.
#[derive(Clone, Copy)]
pub struct Job<'a> {
    pub server: &'a str,
    pub token: &'a str,
    pub id: i64,
    pub url: &'a str,
}

/// Loads one file into `dir`: on from a part left by an earlier try (the original file allows
/// ranges; a conversion starts over), then renamed into place.
pub fn load(
    client: &reqwest::blocking::Client,
    conn: &Connection,
    dir: &Path,
    job: &Job,
    progress: &mut dyn FnMut(Progress),
) -> Outcome {
    let Job {
        server,
        token,
        id,
        url,
    } = *job;
    let folder = server_dir(dir, server);
    if let Err(e) = fs::create_dir_all(&folder) {
        return Outcome::Failed(e.to_string());
    }
    let part = part_file(dir, server, id);
    let have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    let mut request = client
        .get(format!("{}{url}", server.trim_end_matches('/')))
        .bearer_auth(token);
    if have > 0 {
        request = request.header("Range", format!("bytes={have}-"));
    }
    let mut response = match request.send() {
        Ok(r) => r,
        Err(_) => return Outcome::Retry,
    };
    let status = response.status().as_u16();
    match status {
        200 | 206 => {}
        // Only 401 is a revoked token; 403 (the app access turned off for a while) is not, the
        // downloads must not go for it.
        401 => return Outcome::Unauthorized,
        404 | 410 => return Outcome::Failed(format!("HTTP {status}")),
        // The part is as long as the file or longer (a break between its last byte and the
        // rename, or the file changed on the server): from the start next time.
        416 => {
            let _ = fs::remove_file(&part);
            return Outcome::Retry;
        }
        _ => return Outcome::Retry,
    }
    let resume = status == 206 && have > 0;
    let mut received = if resume { have } else { 0 };
    let total = response.content_length().map(|n| n + received);
    let kind = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(resume)
        .truncate(!resume)
        .open(&part);
    let mut file = match file {
        Ok(f) => f,
        Err(e) => return Outcome::Failed(e.to_string()),
    };
    let mut buf = vec![0u8; 64 * 1024];
    let mut last = Instant::now();
    loop {
        match response.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if file.write_all(&buf[..n]).is_err() {
                    return Outcome::Retry;
                }
                received += n as u64;
                // Not for every block: a few times a second is enough to show it.
                if last.elapsed() > Duration::from_millis(250) {
                    last = Instant::now();
                    progress(Progress {
                        server: server.into(),
                        track_id: id,
                        state: "loading",
                        received,
                        total,
                    });
                }
            }
            Err(_) => return Outcome::Retry,
        }
    }
    if total.is_some_and(|t| t != received) {
        return Outcome::Retry;
    }
    drop(file);
    let name = format!("{id}.{}", extension(&kind));
    if fs::rename(&part, folder.join(&name)).is_err() {
        return Outcome::Retry;
    }
    let relative = format!(
        "{}/{name}",
        folder.file_name().unwrap_or_default().to_string_lossy()
    );
    let kept = conn.execute(
        "UPDATE downloads SET state = 'done', file = ?3, bytes = ?4, error = NULL WHERE server = ?1 AND track_id = ?2",
        params![server, id, relative, received as i64],
    );
    // Removed while it loaded (its set deleted): the file must not stay behind unseen.
    if !matches!(kept, Ok(1)) {
        let _ = fs::remove_file(folder.join(&name));
    }
    progress(Progress {
        server: server.into(),
        track_id: id,
        state: "done",
        received,
        total: Some(received),
    });
    Outcome::Done
}

impl Downloads {
    pub fn new(dir: PathBuf, db: PathBuf) -> Self {
        Self {
            dir,
            db,
            tokens: Mutex::new(HashMap::new()),
            paused: AtomicBool::new(false),
            wake: (Mutex::new(false), Condvar::new()),
            pause: Duration::from_secs(30),
            stopped: AtomicBool::new(false),
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn set_token(&self, server: &str, token: Option<String>) {
        let mut tokens = self.tokens.lock().unwrap();
        match token {
            Some(t) => tokens.insert(server.to_string(), t),
            None => tokens.remove(server),
        };
        drop(tokens);
        self.wake();
    }

    /// The same with short waits, for tests.
    #[cfg(test)]
    pub fn with_pause(mut self, pause: Duration) -> Self {
        self.pause = pause;
        self
    }

    /// Ends `run` (tests).
    #[cfg(test)]
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        self.wake();
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
        self.wake();
    }

    pub fn wake(&self) {
        let (lock, cvar) = &self.wake;
        *lock.lock().unwrap() = true;
        cvar.notify_all();
    }

    /// Waits for a wake-up or the time given, whichever comes first.
    fn sleep(&self, time: Duration) {
        let (lock, cvar) = &self.wake;
        let mut woken = lock.lock().unwrap();
        if !*woken {
            woken = cvar.wait_timeout(woken, time).unwrap().0;
        }
        *woken = false;
    }

    /// The worker: one file at a time, as long as the app runs.
    pub fn run(&self, report: impl Fn(Progress), unauthorized: impl Fn(&str)) {
        let Ok(conn) = super::db::open(&self.db) else {
            return;
        };
        // Cut off by the end of the app last time: queued again, on from the part.
        let _ = conn.execute(
            "UPDATE downloads SET state = 'queued' WHERE state = 'loading'",
            [],
        );
        let client = client();
        let mut no_cover = std::collections::HashSet::new();
        let mut no_artist = std::collections::HashSet::new();
        while !self.stopped.load(Ordering::SeqCst) {
            if self.paused.load(Ordering::SeqCst) {
                self.sleep(self.pause * 2);
                continue;
            }
            let tokens = self.tokens.lock().unwrap().clone();
            let servers: Vec<String> = tokens.keys().cloned().collect();
            let Ok(Some((server, id, url))) = next(&conn, &servers) else {
                // Nothing to load: covers of tracks done before there were covers, a few at a time.
                // One that failed not again in this run, and new work first.
                for (server, hash) in missing_covers(&conn, &self.dir, &servers, &no_cover) {
                    if self.stopped.load(Ordering::SeqCst)
                        || matches!(next(&conn, &servers), Ok(Some(_)))
                    {
                        break;
                    }
                    if !load_cover(&client, &self.dir, &server, &tokens[&server], &hash) {
                        no_cover.insert(hash);
                    }
                }
                // The artists' pictures too, for the artist pages offline.
                for (server, artist) in
                    missing_artist_covers(&conn, &self.dir, &servers, &no_artist)
                {
                    if self.stopped.load(Ordering::SeqCst)
                        || matches!(next(&conn, &servers), Ok(Some(_)))
                    {
                        break;
                    }
                    if !load_artist_cover(&client, &self.dir, &server, &tokens[&server], artist) {
                        no_artist.insert((server, artist));
                    }
                }
                self.sleep(self.pause * 2);
                continue;
            };
            let _ = conn.execute(
                "UPDATE downloads SET state = 'loading' WHERE server = ?1 AND track_id = ?2",
                params![server, id],
            );
            report(Progress {
                server: server.clone(),
                track_id: id,
                state: "loading",
                received: 0,
                total: None,
            });
            let job = Job {
                server: &server,
                token: &tokens[&server],
                id,
                url: &url,
            };
            let outcome = load(&client, &conn, &self.dir, &job, &mut |p| report(p));
            match outcome {
                Outcome::Done => {
                    // Its cover too, for the pages offline (once per cover).
                    let cover: Option<String> = conn
                        .query_row("SELECT json_extract(track, '$.cover') FROM downloads WHERE server = ?1 AND track_id = ?2", params![server, id], |r| r.get(0))
                        .ok()
                        .flatten();
                    if let Some(hash) = cover {
                        load_cover(&client, &self.dir, &server, &tokens[&server], &hash);
                    }
                    let artist: Option<i64> = conn
                        .query_row("SELECT json_extract(track, '$.artist_id') FROM downloads WHERE server = ?1 AND track_id = ?2", params![server, id], |r| r.get(0))
                        .ok()
                        .flatten();
                    if let Some(artist) = artist {
                        load_artist_cover(&client, &self.dir, &server, &tokens[&server], artist);
                    }
                }
                Outcome::Retry => {
                    // To the end of the queue: one that keeps failing does not hold up the rest.
                    let _ = conn.execute(
                        "UPDATE downloads SET state = 'queued', added_at = ?3 WHERE server = ?1 AND track_id = ?2 AND state = 'loading'",
                        params![server, id, now_ms()],
                    );
                    report(Progress {
                        server,
                        track_id: id,
                        state: "queued",
                        received: 0,
                        total: None,
                    });
                    // The server away or the network gone: not in a tight loop.
                    self.sleep(self.pause);
                }
                Outcome::Unauthorized => {
                    let _ = conn.execute(
                        "UPDATE downloads SET state = 'queued' WHERE server = ?1 AND track_id = ?2",
                        params![server, id],
                    );
                    self.tokens.lock().unwrap().remove(&server);
                    unauthorized(&server);
                }
                Outcome::Failed(e) => {
                    let _ = conn.execute(
                        "UPDATE downloads SET state = 'failed', error = ?3 WHERE server = ?1 AND track_id = ?2",
                        params![server, id, e],
                    );
                    report(Progress {
                        server,
                        track_id: id,
                        state: "failed",
                        received: 0,
                        total: None,
                    });
                }
            }
        }
    }
}

/// The HTTP client for the files. Desktop: the system's certificates (a company or home CA the
/// user trusts works). Android: Mozilla's root certificates; the system's need Java from Rust.
pub fn client() -> reqwest::blocking::Client {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        // For the whole file: a big one over a slow mobile line fits; a connection that hangs
        // ends then and goes on from its part.
        .timeout(Duration::from_secs(30 * 60));
    #[cfg(target_os = "android")]
    let builder = {
        let roots = rustls::RootCertStore {
            roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
        };
        builder.tls_backend_preconfigured(
            rustls::ClientConfig::builder()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        )
    };
    builder
        .build()
        .unwrap_or_else(|_| reqwest::blocking::Client::new())
}

/// Everything downloaded and done of a server, for the app offline (frontend/src/lib/
/// offlineSource.ts): each set with its tracks in their order, each track as the server listed it
/// with the file to play (`path`).
pub fn catalog(conn: &Connection, dir: &Path, server: &str) -> Result<Value, String> {
    let mut tracks = vec![];
    {
        let mut stmt = conn
            .prepare("SELECT track, file FROM downloads WHERE server = ?1 AND state = 'done' ORDER BY track_id")
            .map_err(err)?;
        let rows = stmt
            .query_map([server], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(err)?;
        for row in rows {
            let (json, file) = row.map_err(err)?;
            let mut track: Value = serde_json::from_str(&json).unwrap_or(Value::Null);
            if let Some(t) = track.as_object_mut() {
                t.insert(
                    "path".into(),
                    Value::String(dir.join(file).to_string_lossy().replace('\\', "/")),
                );
                tracks.push(track);
            }
        }
    }
    let listed: Vec<(String, String, String)> = {
        let mut stmt = conn
            .prepare(
                "SELECT kind, ref, meta FROM download_sets WHERE server = ?1 ORDER BY added_at",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map([server], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)?
    };
    let mut sets = vec![];
    let mut stmt = conn
        .prepare("SELECT track_id FROM download_set_tracks WHERE server = ?1 AND kind = ?2 AND ref = ?3 ORDER BY position")
        .map_err(err)?;
    for (kind, reference, meta) in listed {
        let ids: Vec<i64> = stmt
            .query_map(params![server, kind, reference], |r| r.get(0))
            .map_err(err)?
            .collect::<Result<_, _>>()
            .map_err(err)?;
        sets.push(json!({ "kind": kind, "ref": reference,
            "meta": serde_json::from_str::<Value>(&meta).unwrap_or(Value::Null), "tracks": ids }));
    }
    // The covers there are, and where (offline the pages show them from the files).
    let covers_dir = server_dir(dir, server).join("covers");
    let covers: Vec<String> = fs::read_dir(&covers_dir)
        .map(|d| {
            d.flatten()
                .filter_map(|e| {
                    e.file_name()
                        .to_string_lossy()
                        .strip_suffix(".jpg")
                        .map(String::from)
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(json!({ "sets": sets, "tracks": tracks, "covers": covers,
        "artist_covers": read_artist_covers(dir, server),
        "covers_dir": covers_dir.to_string_lossy().replace('\\', "/") }))
}

/// Everything of one server (its app password was revoked: the ticket's rule).
pub fn forget_server(conn: &Connection, dir: &Path, server: &str) -> Result<(), String> {
    conn.execute("DELETE FROM download_sets WHERE server = ?1", [server])
        .map_err(err)?;
    prune(conn, dir)?;
    let _ = fs::remove_dir_all(server_dir(dir, server));
    Ok(())
}

/// A cover of the server, 600 px, into the server's folder (`covers/<hash>.jpg`), if not there
/// yet. The hash comes from the server: only hex digits, so it cannot point anywhere else.
pub fn load_cover(
    client: &reqwest::blocking::Client,
    dir: &Path,
    server: &str,
    token: &str,
    hash: &str,
) -> bool {
    if hash.is_empty() || hash.len() > 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return false;
    }
    let folder = server_dir(dir, server).join("covers");
    let file = folder.join(format!("{hash}.jpg"));
    if file.exists() {
        return true;
    }
    let Ok(mut response) = client
        .get(format!(
            "{}/api/v1/covers/{hash}/600",
            server.trim_end_matches('/')
        ))
        .bearer_auth(token)
        // A cover is small: a short wait, so a server away does not hold up the worker for long.
        .timeout(Duration::from_secs(20))
        .send()
    else {
        return false;
    };
    if !response.status().is_success() || fs::create_dir_all(&folder).is_err() {
        return false;
    }
    let part = folder.join(format!("{hash}.part"));
    let ok = fs::File::create(&part).is_ok_and(|mut f| response.copy_to(&mut f).is_ok());
    ok && fs::rename(&part, &file).is_ok()
}

/// Covers of done tracks that are not in their server's folder yet (at most 20 at a time).
pub fn missing_covers(
    conn: &Connection,
    dir: &Path,
    servers: &[String],
    skip: &std::collections::HashSet<String>,
) -> Vec<(String, String)> {
    let mut out = vec![];
    let Ok(mut stmt) = conn.prepare(
        "SELECT DISTINCT server, json_extract(track, '$.cover') FROM downloads WHERE state = 'done' AND json_extract(track, '$.cover') IS NOT NULL",
    ) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
    else {
        return out;
    };
    for (server, hash) in rows.flatten() {
        let there = server_dir(dir, &server)
            .join("covers")
            .join(format!("{hash}.jpg"))
            .exists();
        if !there && servers.contains(&server) && !skip.contains(&hash) {
            out.push((server, hash));
            if out.len() >= 20 {
                break;
            }
        }
    }
    out
}

/// Which cover shows which artist (`artist id -> hash`), as the server named it when the artist's
/// picture was loaded: the artist pages offline show it from the covers folder.
fn artist_covers_file(dir: &Path, server: &str) -> PathBuf {
    server_dir(dir, server).join("artist_covers.json")
}

fn read_artist_covers(dir: &Path, server: &str) -> serde_json::Map<String, Value> {
    fs::read_to_string(artist_covers_file(dir, server))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

/// The picture of an artist of the server into the covers folder, and which artist it belongs to.
/// An artist without a picture is noted too (an empty hash), so it is not asked for again.
pub fn load_artist_cover(
    client: &reqwest::blocking::Client,
    dir: &Path,
    server: &str,
    token: &str,
    artist: i64,
) -> bool {
    let Ok(response) = client
        .get(format!(
            "{}/api/v1/artists/{artist}",
            server.trim_end_matches('/')
        ))
        .bearer_auth(token)
        .timeout(Duration::from_secs(20))
        .send()
    else {
        return false;
    };
    if !response.status().is_success() {
        return false;
    }
    let Ok(body) = response.json::<Value>() else {
        return false;
    };
    let hash = body["cover"].as_str().unwrap_or("");
    if !hash.is_empty() && !load_cover(client, dir, server, token, hash) {
        return false;
    }
    let mut map = read_artist_covers(dir, server);
    map.insert(artist.to_string(), Value::String(hash.to_string()));
    let file = artist_covers_file(dir, server);
    if fs::create_dir_all(server_dir(dir, server)).is_err() {
        return false;
    }
    let part = file.with_extension("part");
    fs::write(&part, Value::Object(map).to_string()).is_ok() && fs::rename(&part, &file).is_ok()
}

/// Artists of done tracks whose picture is not loaded yet (at most 20 at a time).
pub fn missing_artist_covers(
    conn: &Connection,
    dir: &Path,
    servers: &[String],
    skip: &std::collections::HashSet<(String, i64)>,
) -> Vec<(String, i64)> {
    let mut out = vec![];
    let Ok(mut stmt) = conn.prepare(
        "SELECT DISTINCT server, json_extract(track, '$.artist_id') FROM downloads WHERE state = 'done' AND json_extract(track, '$.artist_id') IS NOT NULL",
    ) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) else {
        return out;
    };
    let mut known: HashMap<String, serde_json::Map<String, Value>> = HashMap::new();
    for (server, artist) in rows.flatten() {
        if !servers.contains(&server) || skip.contains(&(server.clone(), artist)) {
            continue;
        }
        let map = known
            .entry(server.clone())
            .or_insert_with(|| read_artist_covers(dir, &server));
        if !map.contains_key(&artist.to_string()) {
            out.push((server, artist));
            if out.len() >= 20 {
                break;
            }
        }
    }
    out
}
