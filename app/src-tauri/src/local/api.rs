//! The local library in the REST API's shapes (backend/audium/api/library.py): the frontend's
//! pages ask for "/albums?sort=added&limit=12" and get the same JSON as from a server
//! (frontend/src/lib/localSource.ts). Only the library's reading part; what a device without a
//! server cannot do answers 404, and the pages leave it out anyway (source capabilities).

use rusqlite::{params_from_iter, types::Value as Sql, Connection, OptionalExtension, Row};
use serde_json::{json, Map, Value};

/// An answer the API would give as an error: status, code, message.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct ApiError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

fn not_found(what: &str) -> ApiError {
    ApiError {
        status: 404,
        code: "not_found",
        message: format!("{what} not found"),
    }
}

fn bad(message: &str) -> ApiError {
    ApiError {
        status: 422,
        code: "invalid",
        message: message.into(),
    }
}

fn db(e: rusqlite::Error) -> ApiError {
    ApiError {
        status: 500,
        code: "error",
        message: e.to_string(),
    }
}

type Params = Map<String, Value>;

fn text<'a>(p: &'a Params, key: &str) -> Option<&'a str> {
    p.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn int(p: &Params, key: &str) -> Option<i64> {
    match p.get(key)? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        Value::Bool(b) => Some(*b as i64),
        _ => None,
    }
}

fn ints(p: &Params, key: &str) -> Vec<i64> {
    match p.get(key) {
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok()))
            .collect(),
        Some(v) => int(&Params::from_iter([(key.to_string(), v.clone())]), key)
            .into_iter()
            .collect(),
        None => vec![],
    }
}

fn limit(p: &Params, default: i64, max: i64) -> i64 {
    int(p, "limit").unwrap_or(default).clamp(1, max)
}

fn like(q: &str) -> String {
    format!(
        "%{}%",
        q.replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    )
}

/// Answers one request; `path` without query (the parameters come apart).
pub fn handle(conn: &Connection, method: &str, path: &str, p: &Params) -> Result<Value, ApiError> {
    let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
    if method != "GET" {
        return Err(not_found(path));
    }
    match parts.as_slice() {
        ["albums"] => albums(conn, p),
        ["albums", "letters"] => letters(conn, "SELECT upper(substr(al.title, 1, 1)) FROM albums al ORDER BY al.title COLLATE NOCASE"),
        ["albums", id] => album(conn, id.parse().map_err(|_| not_found("album"))?),
        ["artists"] => artists(conn, p),
        ["artists", "letters"] => letters(conn, "SELECT upper(substr(name, 1, 1)) FROM artists a WHERE EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id = a.id) ORDER BY name COLLATE NOCASE"),
        ["artists", id] => artist(conn, id.parse().map_err(|_| not_found("artist"))?),
        ["tracks"] => tracks(conn, p),
        ["tracks", "letters"] => letters(conn, "SELECT upper(substr(title, 1, 1)) FROM tracks ORDER BY title COLLATE NOCASE"),
        ["tracks", "ids"] => track_ids(conn, p),
        ["tracks", "first"] => first_track(conn, p),
        ["tracks", "by-ids"] => by_ids(conn, &ints(p, "ids")),
        ["tracks", id] => {
            let id: i64 = id.parse().map_err(|_| not_found("track"))?;
            by_ids(conn, &[id])?.as_array().and_then(|a| a.first().cloned()).ok_or_else(|| not_found("track"))
        }
        ["search"] => search(conn, p),
        // What the pages ask at the start that the device fills only later (playlists, favorites
        // and history: step 4) or never (no server): empty, not an error.
        ["playlists"] | ["history"] | ["history", "recent"] | ["history", "albums"] | ["radio", "suggestions"] | ["autoplaylists"] | ["devices"] | ["users"] => Ok(json!([])),
        ["favorites", _, "ids"] => Ok(json!({ "ids": [] })),
        ["favorites", _] => Ok(json!({ "items": [], "next_cursor": Value::Null, "total": 0 })),
        _ => Err(not_found(path)),
    }
}

const TRACK: &str = "SELECT t.id, t.title, ar.name, t.artist_id, al.title, t.album_id, t.track_no, t.disc_no, t.year,
    t.duration_ms, t.codec, t.bitrate, coalesce(t.cover, al.cover), t.path
    FROM tracks t JOIN artists ar ON ar.id = t.artist_id JOIN albums al ON al.id = t.album_id";

fn track(r: &Row) -> rusqlite::Result<Value> {
    let artist: String = r.get(2)?;
    let artist_id: i64 = r.get(3)?;
    Ok(json!({
        "id": r.get::<_, i64>(0)?,
        "title": r.get::<_, String>(1)?,
        "artist": artist,
        "artist_id": artist_id,
        "artists": [{ "id": artist_id, "name": artist }],
        "album": r.get::<_, String>(4)?,
        "album_id": r.get::<_, i64>(5)?,
        "track_no": r.get::<_, Option<i64>>(6)?,
        "disc_no": r.get::<_, Option<i64>>(7)?,
        "year": r.get::<_, Option<i64>>(8)?,
        "duration_ms": r.get::<_, i64>(9)?,
        "codec": r.get::<_, Option<String>>(10)?,
        "bitrate": r.get::<_, Option<i64>>(11)?.map(|kbps| kbps * 1000),
        "cover": r.get::<_, Option<String>>(12)?,
        "replaygain": Value::Null,
        // Only the device's own source has it: where to play the file from.
        "path": r.get::<_, String>(13)?,
    }))
}

const ALBUM: &str = "SELECT al.id, al.title, ar.name, al.artist_id, al.year,
    (SELECT count(*) FROM tracks t WHERE t.album_id = al.id),
    (SELECT coalesce(sum(duration_ms), 0) FROM tracks t WHERE t.album_id = al.id),
    al.added_at, al.cover
    FROM albums al JOIN artists ar ON ar.id = al.artist_id";

fn album_row(r: &Row) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, i64>(0)?,
        "title": r.get::<_, String>(1)?,
        "artist": r.get::<_, String>(2)?,
        "artist_id": r.get::<_, i64>(3)?,
        "year": r.get::<_, Option<i64>>(4)?,
        "track_count": r.get::<_, i64>(5)?,
        "duration_ms": r.get::<_, i64>(6)?,
        "compilation": false,
        "added_at": r.get::<_, i64>(7)?,
        "cover": r.get::<_, Option<String>>(8)?,
    }))
}

const ARTIST: &str = "SELECT a.id, a.name,
    (SELECT count(*) FROM albums al WHERE al.artist_id = a.id),
    (SELECT count(*) FROM tracks t WHERE t.artist_id = a.id),
    (SELECT al.cover FROM albums al WHERE al.artist_id = a.id AND al.cover IS NOT NULL ORDER BY al.year DESC LIMIT 1)
    FROM artists a";

fn artist_row(r: &Row) -> rusqlite::Result<Value> {
    let cover: Option<String> = r.get(4)?;
    Ok(json!({
        "id": r.get::<_, i64>(0)?,
        "name": r.get::<_, String>(1)?,
        "album_count": r.get::<_, i64>(2)?,
        "track_count": r.get::<_, i64>(3)?,
        "cover": cover,
        "fallback_cover": cover,
    }))
}

fn list(
    conn: &Connection,
    sql: &str,
    args: Vec<Sql>,
    map: fn(&Row) -> rusqlite::Result<Value>,
) -> Result<Vec<Value>, ApiError> {
    let mut stmt = conn.prepare(sql).map_err(db)?;
    let rows = stmt.query_map(params_from_iter(args), map).map_err(db)?;
    rows.collect::<Result<_, _>>().map_err(db)
}

fn count(conn: &Connection, sql: &str, args: Vec<Sql>) -> Result<i64, ApiError> {
    conn.query_row(
        &format!("SELECT count(*) FROM ({sql})"),
        params_from_iter(args),
        |r| r.get(0),
    )
    .map_err(db)
}

/// A page as the API gives it: items, total, no cursor (offsets only).
fn page(
    conn: &Connection,
    sql: &str,
    order: &str,
    args: Vec<Sql>,
    p: &Params,
    map: fn(&Row) -> rusqlite::Result<Value>,
) -> Result<Value, ApiError> {
    let total = count(conn, sql, args.clone())?;
    let lim = limit(p, 100, 1000);
    let offset = int(p, "offset").unwrap_or(0).max(0);
    let items = list(
        conn,
        &format!("{sql} {order} LIMIT {lim} OFFSET {offset}"),
        args,
        map,
    )?;
    Ok(json!({ "items": items, "next_cursor": Value::Null, "total": total }))
}

fn desc(p: &Params, default_desc: bool) -> &'static str {
    match text(p, "order") {
        Some("desc") => "DESC",
        Some("asc") => "ASC",
        _ if default_desc => "DESC",
        _ => "ASC",
    }
}

fn albums(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let mut wh = vec![];
    let mut args: Vec<Sql> = vec![];
    if let Some(a) = int(p, "artist_id") {
        wh.push("al.artist_id = ?");
        args.push(a.into());
    }
    if let Some(a) = int(p, "appears_on") {
        wh.push("al.artist_id != ? AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id AND t.artist_id = ?)");
        args.push(a.into());
        args.push(a.into());
    }
    if let Some(q) = text(p, "q") {
        wh.push("(al.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\')");
        args.push(like(q).into());
        args.push(like(q).into());
    }
    let sql = format!(
        "{ALBUM}{}{}",
        if wh.is_empty() { "" } else { " WHERE " },
        wh.join(" AND ")
    );
    let order = match text(p, "sort").unwrap_or("title") {
        "artist" => format!(
            "ORDER BY ar.name COLLATE NOCASE {0}, al.year {0}, al.title COLLATE NOCASE",
            desc(p, false)
        ),
        "year" => format!(
            "ORDER BY al.year {0}, al.title COLLATE NOCASE",
            desc(p, false)
        ),
        "added" => format!("ORDER BY al.added_at {0}, al.id {0}", desc(p, true)),
        _ => format!("ORDER BY al.title COLLATE NOCASE {}", desc(p, false)),
    };
    page(conn, &sql, &order, args, p, album_row)
}

fn album(conn: &Connection, id: i64) -> Result<Value, ApiError> {
    let mut out = conn
        .query_row(&format!("{ALBUM} WHERE al.id = ?1"), [id], album_row)
        .optional()
        .map_err(db)?
        .ok_or_else(|| not_found("album"))?;
    let tracks = list(
        conn,
        &format!("{TRACK} WHERE t.album_id = ? ORDER BY t.disc_no, t.track_no, t.title"),
        vec![id.into()],
        track,
    )?;
    out["cover_color"] = Value::Null;
    out["tracks"] = tracks.into();
    out["discs"] = json!([]);
    Ok(out)
}

fn artists(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let mut sql = format!("{ARTIST} WHERE EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id = a.id OR t.album_id IN (SELECT id FROM albums WHERE artist_id = a.id))");
    let mut args: Vec<Sql> = vec![];
    if let Some(q) = text(p, "q") {
        sql.push_str(" AND a.name LIKE ? ESCAPE '\\'");
        args.push(like(q).into());
    }
    page(
        conn,
        &sql,
        "ORDER BY a.name COLLATE NOCASE",
        args,
        p,
        artist_row,
    )
}

fn artist(conn: &Connection, id: i64) -> Result<Value, ApiError> {
    conn.query_row(&format!("{ARTIST} WHERE a.id = ?1"), [id], artist_row)
        .optional()
        .map_err(db)?
        .ok_or_else(|| not_found("artist"))
}

/// The track list the library, an artist page and a pool play from, with its filter.
fn track_filter(p: &Params) -> (String, Vec<Sql>, String) {
    let mut wh = vec![];
    let mut args: Vec<Sql> = vec![];
    if let Some(a) = int(p, "artist_id") {
        wh.push("(t.artist_id = ? OR al.artist_id = ?)");
        args.push(a.into());
        args.push(a.into());
    }
    if let Some(q) = text(p, "q") {
        wh.push("(t.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\' OR al.title LIKE ? ESCAPE '\\')");
        for _ in 0..3 {
            args.push(like(q).into());
        }
    }
    let where_ = if wh.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", wh.join(" AND "))
    };
    let order = match text(p, "sort").unwrap_or("title") {
        "added" => format!("ORDER BY t.added_at {0}, t.id {0}", desc(p, true)),
        "year" => format!(
            "ORDER BY t.year {0}, al.title COLLATE NOCASE, t.disc_no, t.track_no",
            desc(p, false)
        ),
        _ => format!("ORDER BY t.title COLLATE NOCASE {}", desc(p, false)),
    };
    (where_, args, order)
}

fn tracks(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let (wh, args, order) = track_filter(p);
    page(conn, &format!("{TRACK}{wh}"), &order, args, p, track)
}

fn track_ids(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let (wh, args, order) = track_filter(p);
    let sql = format!("SELECT t.id FROM tracks t JOIN artists ar ON ar.id = t.artist_id JOIN albums al ON al.id = t.album_id{wh} {order}");
    let mut stmt = conn.prepare(&sql).map_err(db)?;
    let ids: Vec<i64> = stmt
        .query_map(params_from_iter(args), |r| r.get(0))
        .map_err(db)?
        .collect::<Result<_, _>>()
        .map_err(db)?;
    Ok(json!(ids))
}

fn first_track(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let (wh, args, order) = track_filter(p);
    let order = if int(p, "shuffle").unwrap_or(0) != 0 {
        "ORDER BY random()".to_string()
    } else {
        order
    };
    let first = conn
        .query_row(
            &format!("{TRACK}{wh} {order} LIMIT 1"),
            params_from_iter(args),
            track,
        )
        .optional()
        .map_err(db)?;
    Ok(first.unwrap_or(Value::Null))
}

fn by_ids(conn: &Connection, ids: &[i64]) -> Result<Value, ApiError> {
    if ids.len() > 200 {
        return Err(bad("at most 200 ids"));
    }
    if ids.is_empty() {
        return Ok(json!([]));
    }
    let marks = vec!["?"; ids.len()].join(",");
    let found = list(
        conn,
        &format!("{TRACK} WHERE t.id IN ({marks})"),
        ids.iter().map(|i| Sql::from(*i)).collect(),
        track,
    )?;
    // In the order asked for, as the server does.
    let by: std::collections::HashMap<i64, Value> = found
        .into_iter()
        .map(|t| (t["id"].as_i64().unwrap_or(0), t))
        .collect();
    Ok(Value::Array(
        ids.iter().filter_map(|i| by.get(i).cloned()).collect(),
    ))
}

fn search(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let Some(q) = text(p, "q") else {
        return Ok(json!({ "tracks": [], "albums": [], "artists": [] }));
    };
    let lim = limit(p, 24, 100);
    let types = text(p, "types").unwrap_or("track,album,artist");
    let pat = like(q);
    let prefix = format!("{}%", q.replace('%', "\\%").replace('_', "\\_"));
    let want = |t: &str| {
        types
            .split(',')
            .any(|x| x.trim().trim_end_matches('s') == t)
    };
    // Names that begin with the words first, then those that contain them.
    let tracks = if want("track") {
        list(conn, &format!("{TRACK} WHERE t.title LIKE ?1 ESCAPE '\\' OR ar.name LIKE ?1 ESCAPE '\\' ORDER BY t.title NOT LIKE ?2 ESCAPE '\\', t.title COLLATE NOCASE LIMIT {lim}"), vec![pat.clone().into(), prefix.clone().into()], track)?
    } else {
        vec![]
    };
    let albums = if want("album") {
        list(conn, &format!("{ALBUM} WHERE al.title LIKE ?1 ESCAPE '\\' OR ar.name LIKE ?1 ESCAPE '\\' ORDER BY al.title NOT LIKE ?2 ESCAPE '\\', al.title COLLATE NOCASE LIMIT {lim}"), vec![pat.clone().into(), prefix.clone().into()], album_row)?
    } else {
        vec![]
    };
    let artists = if want("artist") {
        list(conn, &format!("{ARTIST} WHERE a.name LIKE ?1 ESCAPE '\\' AND EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id = a.id) ORDER BY a.name NOT LIKE ?2 ESCAPE '\\', a.name COLLATE NOCASE LIMIT {lim}"), vec![pat.into(), prefix.into()], artist_row)?
    } else {
        vec![]
    };
    Ok(json!({ "tracks": tracks, "albums": albums, "artists": artists }))
}

/// A-Z index: the first entry of each initial (as /albums/letters on the server).
fn letters(conn: &Connection, sql: &str) -> Result<Value, ApiError> {
    let mut stmt = conn.prepare(sql).map_err(db)?;
    let initials: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .map_err(db)?
        .collect::<Result<_, _>>()
        .map_err(db)?;
    let mut out = vec![];
    for (i, l) in initials.iter().enumerate() {
        // "A"-"Z", "#" for digits, symbols and other scripts (as the server).
        let letter = if l.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
            l.clone()
        } else {
            "#".into()
        };
        if out
            .last()
            .map(|v: &Value| v["letter"] != letter)
            .unwrap_or(true)
            && !out.iter().any(|v: &Value| v["letter"] == letter)
        {
            out.push(json!({ "letter": letter, "offset": i }));
        }
    }
    Ok(json!(out))
}
