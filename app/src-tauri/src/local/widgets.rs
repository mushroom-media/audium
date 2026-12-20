//! A small extract of the library for the Android home screen widgets (ticket "Widgets ohne
//! Server"). A widget lives in the plugin's Kotlin code, not in the WebView, and it must work when
//! the app is not running (a tap on a playlist, the album of the day at midnight), so it cannot ask
//! the library over `local_request`. Instead the app keeps `widgets.json` next to the database
//! whenever playlists, covers or the folders change: the playlists with their tracks (where each
//! file is), and the albums that have a cover. The plugin only reads it (LocalLibrary.kt) and never
//! the database; it writes nothing, and the music folders stay untouched.

use super::api::{self, Params};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::path::Path;

/// Next to `library.db`.
pub const FILE: &str = "widgets.json";

/// As many tracks of a playlist as the server's widget plays (a widget plays no longer list).
const MAX_TRACKS: i64 = 1000;

/// Whether a request changes what the widgets show: playlists (their tracks, names, covers) and
/// pictures set by hand (an album's, a playlist's).
pub fn affects(method: &str, path: &str) -> bool {
    method != "GET" && (path.starts_with("/playlists") || path.contains("/cover"))
}

fn track(t: &Value) -> Value {
    json!({
        "id": t["id"],
        "title": t["title"],
        "artist": t["artist"],
        "album": t["album"],
        "path": t["path"],
        "cover": t["cover"],
        "ms": t["duration_ms"],
    })
}

/// The extract: `ready` (at least one music folder), the number of tracks, the folder of the
/// covers (`<hash>_<size>.jpg`), the playlists and the albums with a cover.
pub fn build(conn: &Connection, covers: &Path) -> Result<Value, String> {
    let count = |sql: &str| {
        conn.query_row(sql, [], |r| r.get::<_, i64>(0))
            .map_err(|e| e.to_string())
    };
    let roots = count("SELECT count(*) FROM roots")?;
    let tracks = count("SELECT count(*) FROM tracks")?;
    let none = Params::new();
    let describe = |e: api::ApiError| e.message;
    let mut playlists = vec![];
    let all = api::handle(conn, "GET", "/playlists", &none, &Value::Null).map_err(describe)?;
    for p in all.as_array().into_iter().flatten() {
        let items = api::handle(
            conn,
            "GET",
            &format!("/playlists/{}/items", p["id"]),
            &Params::from_iter([("limit".to_string(), json!(MAX_TRACKS))]),
            &Value::Null,
        )
        .map_err(describe)?;
        let tracks: Vec<Value> = items["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|i| i["available"].as_bool().unwrap_or(true))
            .map(|i| track(&i["track"]))
            .collect();
        playlists.push(json!({
            "id": p["id"],
            "name": p["name"],
            // Its own picture, else the first track's (own.rs `playlist`).
            "cover": p["cover"],
            "preset": p["cover_preset"],
            "tracks": tracks,
        }));
    }
    let mut stmt = conn
        .prepare(
            "SELECT al.id, al.title, ar.name, coalesce(al.custom_cover, al.cover)
             FROM albums al JOIN artists ar ON ar.id = al.artist_id
             WHERE coalesce(al.custom_cover, al.cover) IS NOT NULL
               AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id)
             ORDER BY al.id",
        )
        .map_err(|e| e.to_string())?;
    let albums: Vec<Value> = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "title": r.get::<_, String>(1)?,
                "artist": r.get::<_, String>(2)?,
                "cover": r.get::<_, String>(3)?,
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "version": 1,
        "ready": roots > 0,
        "tracks": tracks,
        "covers": covers.to_string_lossy(),
        "playlists": playlists,
        "albums": albums,
    }))
}

/// Writes the extract to `file`, beside it first and then moved in: a widget never reads half of it.
pub fn export(conn: &Connection, covers: &Path, file: &Path) -> Result<(), String> {
    let text = serde_json::to_vec(&build(conn, covers)?).map_err(|e| e.to_string())?;
    let tmp = file.with_extension("json.part");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, file).map_err(|e| e.to_string())
}
