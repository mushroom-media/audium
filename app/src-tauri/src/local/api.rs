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

pub(super) fn not_found(what: &str) -> ApiError {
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

pub(super) fn db(e: rusqlite::Error) -> ApiError {
    ApiError {
        status: 500,
        code: "error",
        message: e.to_string(),
    }
}

pub(super) type Params = Map<String, Value>;

fn text<'a>(p: &'a Params, key: &str) -> Option<&'a str> {
    p.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

pub(super) fn int(p: &Params, key: &str) -> Option<i64> {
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
pub fn handle(
    conn: &Connection,
    method: &str,
    path: &str,
    p: &Params,
    body: &Value,
) -> Result<Value, ApiError> {
    let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
    // Playlists, favorites and history: the device's own (own.rs). A change as a whole or not at
    // all: a playlist half filled when a track was gone meanwhile would stay.
    if method == "GET" {
        if let Some(answer) = super::own::handle(conn, method, &parts, p, body) {
            return answer;
        }
    } else {
        let tx = conn.unchecked_transaction().map_err(db)?;
        if let Some(answer) = super::own::handle(&tx, method, &parts, p, body) {
            if answer.is_ok() {
                tx.commit().map_err(db)?;
            }
            return answer;
        }
    }
    if method != "GET" {
        return Err(not_found(path));
    }
    match parts.as_slice() {
        ["albums"] => albums(conn, p),
        ["albums", "letters"] => letters(conn, album_query(p)),
        ["albums", id] => album(conn, id.parse().map_err(|_| not_found("album"))?),
        ["artists"] => artists(conn, p),
        ["artists", "letters"] => letters(conn, artist_query(p)),
        ["artists", id] => artist(conn, id.parse().map_err(|_| not_found("artist"))?),
        ["tracks"] => tracks(conn, p),
        ["tracks", "letters"] => letters(conn, track_query(p)),
        ["tracks", "ids"] => track_ids(conn, p),
        ["tracks", "first"] => first_track(conn, p),
        ["tracks", "by-ids"] => by_ids(conn, &ints(p, "ids")),
        ["tracks", id] => {
            let id: i64 = id.parse().map_err(|_| not_found("track"))?;
            by_ids(conn, &[id])?
                .as_array()
                .and_then(|a| a.first().cloned())
                .ok_or_else(|| not_found("track"))
        }
        ["search"] => search(conn, p),
        // What a server would list that the device has none of: empty, not an error.
        ["history"]
        | ["history", "albums"]
        | ["radio", "suggestions"]
        | ["autoplaylists"]
        | ["devices"]
        | ["users"] => Ok(json!([])),
        _ => Err(not_found(path)),
    }
}

// Each list as its columns and its FROM, put together for one row, a page, a count or letters.
macro_rules! track_cols {
    () => {
        "t.id, t.title, ar.name, t.artist_id, al.title, t.album_id, t.track_no, t.disc_no, t.year,
        t.duration_ms, t.codec, t.bitrate, coalesce(al.custom_cover, t.cover, al.cover), t.path, t.added_at"
    };
}
macro_rules! track_from {
    () => {
        "FROM tracks t JOIN artists ar ON ar.id = t.artist_id JOIN albums al ON al.id = t.album_id"
    };
}
/// A track's columns (tracks t, artists ar, albums al joined), read by `track_at`.
pub(super) const TRACK_COLS: &str = track_cols!();
const TRACK_FROM: &str = track_from!();
const TRACK: &str = concat!("SELECT ", track_cols!(), " ", track_from!());

fn track(r: &Row) -> rusqlite::Result<Value> {
    track_at(r, 0)
}

/// A track from the row's columns from `base` on (TRACK_COLS).
pub(super) fn track_at(r: &Row, base: usize) -> rusqlite::Result<Value> {
    let col = |i: usize| base + i;
    let artist: String = r.get(col(2))?;
    let artist_id: i64 = r.get(col(3))?;
    Ok(json!({
        "id": r.get::<_, i64>(col(0))?,
        "title": r.get::<_, String>(col(1))?,
        "artist": artist,
        "artist_id": artist_id,
        "artists": [{ "id": artist_id, "name": artist }],
        "album": r.get::<_, String>(col(4))?,
        "album_id": r.get::<_, i64>(col(5))?,
        "track_no": r.get::<_, Option<i64>>(col(6))?,
        "disc_no": r.get::<_, Option<i64>>(col(7))?,
        "year": r.get::<_, Option<i64>>(col(8))?,
        "duration_ms": r.get::<_, i64>(col(9))?,
        "codec": r.get::<_, Option<String>>(col(10))?,
        "bitrate": r.get::<_, Option<i64>>(col(11))?.map(|kbps| kbps * 1000),
        "cover": r.get::<_, Option<String>>(col(12))?,
        "replaygain": Value::Null,
        // Only the device's own source has it: where to play the file from.
        "path": r.get::<_, String>(col(13))?,
        // For the mixed library, which puts the device's tracks among the server's by this time.
        "added_at": r.get::<_, i64>(col(14))?,
    }))
}

macro_rules! album_cols {
    () => {
        "al.id, al.title, ar.name, al.artist_id, al.year,
        (SELECT count(*) FROM tracks t WHERE t.album_id = al.id),
        (SELECT coalesce(sum(duration_ms), 0) FROM tracks t WHERE t.album_id = al.id),
        al.added_at, coalesce(al.custom_cover, al.cover), al.custom_cover IS NOT NULL"
    };
}
macro_rules! album_from {
    () => {
        "FROM albums al JOIN artists ar ON ar.id = al.artist_id"
    };
}
const ALBUM_COLS: &str = album_cols!();
const ALBUM_FROM: &str = album_from!();
const ALBUM: &str = concat!("SELECT ", album_cols!(), " ", album_from!());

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
        // Set by hand in the app (usercover.rs), not found by the scan.
        "custom_cover": r.get::<_, bool>(9)?,
    }))
}

macro_rules! artist_cols {
    () => {
        "a.id, a.name,
        (SELECT count(*) FROM albums al WHERE al.artist_id = a.id),
        (SELECT count(*) FROM tracks t WHERE t.artist_id = a.id),
        (SELECT coalesce(al.custom_cover, al.cover) FROM albums al WHERE al.artist_id = a.id AND coalesce(al.custom_cover, al.cover) IS NOT NULL ORDER BY al.year DESC LIMIT 1)"
    };
}
const ARTIST_COLS: &str = artist_cols!();
const ARTIST_FROM: &str = "FROM artists a";
const ARTIST: &str = concat!("SELECT ", artist_cols!(), " FROM artists a");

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

/// A list: what it selects from (FROM ... WHERE ...), its arguments, its order, and the expression
/// whose first letter the A-Z index uses. One for the page, its count and its letters, so they
/// always agree.
struct Query {
    from: String,
    args: Vec<Sql>,
    order: String,
    key: &'static str,
    /// No filter: the count can skip the joins.
    plain_count: Option<&'static str>,
}

/// A page as the API gives it: items, total, no cursor (offsets only).
fn page(
    conn: &Connection,
    cols: &str,
    q: Query,
    p: &Params,
    map: fn(&Row) -> rusqlite::Result<Value>,
) -> Result<Value, ApiError> {
    let total = match q.plain_count {
        Some(sql) => conn.query_row(sql, [], |r| r.get(0)).map_err(db)?,
        None => count(conn, &format!("SELECT 1 {}", q.from), q.args.clone())?,
    };
    let lim = limit(p, 100, 1000);
    let offset = int(p, "offset").unwrap_or(0).max(0);
    let items = list(
        conn,
        &format!(
            "SELECT {cols} {} {} LIMIT {lim} OFFSET {offset}",
            q.from, q.order
        ),
        q.args,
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

fn album_query(p: &Params) -> Query {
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
    let (order, key) = match text(p, "sort").unwrap_or("title") {
        "artist" => (
            format!(
                "ORDER BY ar.name COLLATE NOCASE {0}, al.year {0}, al.title COLLATE NOCASE",
                desc(p, false)
            ),
            "ar.name",
        ),
        "year" => (
            format!(
                "ORDER BY al.year {0}, al.title COLLATE NOCASE",
                desc(p, false)
            ),
            "al.title",
        ),
        "added" => (
            format!("ORDER BY al.added_at {0}, al.id {0}", desc(p, true)),
            "al.title",
        ),
        _ => (
            format!("ORDER BY al.title COLLATE NOCASE {}", desc(p, false)),
            "al.title",
        ),
    };
    let plain_count = wh.is_empty().then_some("SELECT count(*) FROM albums");
    Query {
        from: format!(
            "{ALBUM_FROM}{}{}",
            if wh.is_empty() { "" } else { " WHERE " },
            wh.join(" AND ")
        ),
        args,
        order,
        key,
        plain_count,
    }
}

fn albums(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    page(conn, ALBUM_COLS, album_query(p), p, album_row)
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

/// role "album" (the default, as on the server): those with albums of their own; "all": also those
/// only on others' albums as track artists.
fn artist_query(p: &Params) -> Query {
    let mut from = match text(p, "role").unwrap_or("album") {
        "all" => format!("{ARTIST_FROM} WHERE (EXISTS (SELECT 1 FROM albums al WHERE al.artist_id = a.id) OR EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id = a.id))"),
        _ => format!("{ARTIST_FROM} WHERE EXISTS (SELECT 1 FROM albums al WHERE al.artist_id = a.id)"),
    };
    let mut args: Vec<Sql> = vec![];
    if let Some(q) = text(p, "q") {
        from.push_str(" AND a.name LIKE ? ESCAPE '\\'");
        args.push(like(q).into());
    }
    Query {
        from,
        args,
        order: "ORDER BY a.name COLLATE NOCASE".into(),
        key: "a.name",
        plain_count: None,
    }
}

fn artists(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    page(conn, ARTIST_COLS, artist_query(p), p, artist_row)
}

fn artist(conn: &Connection, id: i64) -> Result<Value, ApiError> {
    conn.query_row(&format!("{ARTIST} WHERE a.id = ?1"), [id], artist_row)
        .optional()
        .map_err(db)?
        .ok_or_else(|| not_found("artist"))
}

/// The track list the library, an artist page and a pool play from, with its filter.
fn track_query(p: &Params) -> Query {
    let mut wh = vec![];
    let mut args: Vec<Sql> = vec![];
    if let Some(a) = int(p, "artist_id") {
        // Two indexed lookups, not a scan of all tracks (an OR across both tables would be one).
        wh.push("(t.artist_id = ? OR t.album_id IN (SELECT id FROM albums WHERE artist_id = ?))");
        args.push(a.into());
        args.push(a.into());
    }
    if let Some(q) = text(p, "q") {
        wh.push("(t.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\' OR al.title LIKE ? ESCAPE '\\')");
        for _ in 0..3 {
            args.push(like(q).into());
        }
    }
    let order = match text(p, "sort").unwrap_or("title") {
        "added" => format!("ORDER BY t.added_at {0}, t.id {0}", desc(p, true)),
        "year" => format!(
            "ORDER BY t.year {0}, al.title COLLATE NOCASE, t.disc_no, t.track_no",
            desc(p, false)
        ),
        _ => format!("ORDER BY t.title COLLATE NOCASE {}", desc(p, false)),
    };
    let plain_count = wh.is_empty().then_some("SELECT count(*) FROM tracks");
    Query {
        from: format!(
            "{TRACK_FROM}{}{}",
            if wh.is_empty() { "" } else { " WHERE " },
            wh.join(" AND ")
        ),
        args,
        order,
        key: "t.title",
        plain_count,
    }
}

fn tracks(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    page(conn, TRACK_COLS, track_query(p), p, track)
}

fn track_ids(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let q = track_query(p);
    let mut stmt = conn
        .prepare(&format!("SELECT t.id {} {}", q.from, q.order))
        .map_err(db)?;
    let ids: Vec<i64> = stmt
        .query_map(params_from_iter(q.args), |r| r.get(0))
        .map_err(db)?
        .collect::<Result<_, _>>()
        .map_err(db)?;
    Ok(json!(ids))
}

fn first_track(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let q = track_query(p);
    let order = if int(p, "shuffle").unwrap_or(0) != 0 {
        "ORDER BY random()".to_string()
    } else {
        q.order
    };
    let first = conn
        .query_row(
            &format!("SELECT {TRACK_COLS} {} {order} LIMIT 1", q.from),
            params_from_iter(q.args),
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

/// A-Z index: the first entry of each initial (as /albums/letters on the server), from the same
/// filter and order as the list, so the offsets point into it.
fn letters(conn: &Connection, q: Query) -> Result<Value, ApiError> {
    let mut stmt = conn
        .prepare(&format!(
            "SELECT upper(substr({}, 1, 1)) {} {}",
            q.key, q.from, q.order
        ))
        .map_err(db)?;
    let initials: Vec<String> = stmt
        .query_map(params_from_iter(q.args), |r| r.get(0))
        .map_err(db)?
        .collect::<Result<_, _>>()
        .map_err(db)?;
    let mut out: Vec<Value> = vec![];
    for (i, l) in initials.iter().enumerate() {
        // "A"-"Z", "#" for digits, symbols and other scripts (as the server).
        let letter = if l.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
            l.clone()
        } else {
            "#".into()
        };
        if !out.iter().any(|v| v["letter"] == letter) {
            out.push(json!({ "letter": letter, "offset": i }));
        }
    }
    Ok(json!(out))
}

/// The SQL of a list's page as `page` runs it, for the query plan tests (tests.rs).
#[cfg(test)]
pub(super) fn page_sql(list: &str, p: &Params) -> (String, Vec<Sql>) {
    let (cols, q) = match list {
        "tracks" => (TRACK_COLS, track_query(p)),
        "albums" => (ALBUM_COLS, album_query(p)),
        _ => (ARTIST_COLS, artist_query(p)),
    };
    (
        format!("SELECT {cols} {} {} LIMIT 100 OFFSET 0", q.from, q.order),
        q.args,
    )
}

/// Tracks, albums or artists by id, in the order asked for (favorites, statistics).
pub(super) fn items_by_ids(
    conn: &Connection,
    kind: &str,
    ids: &[i64],
) -> Result<Vec<Value>, ApiError> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let marks = vec!["?"; ids.len()].join(",");
    let args: Vec<Sql> = ids.iter().map(|i| Sql::from(*i)).collect();
    let found = match kind {
        "track" => list(
            conn,
            &format!("{TRACK} WHERE t.id IN ({marks})"),
            args,
            track,
        )?,
        "album" => list(
            conn,
            &format!("{ALBUM} WHERE al.id IN ({marks})"),
            args,
            album_row,
        )?,
        "artist" => list(
            conn,
            &format!("{ARTIST} WHERE a.id IN ({marks})"),
            args,
            artist_row,
        )?,
        _ => return Err(not_found("kind")),
    };
    let by: std::collections::HashMap<i64, Value> = found
        .into_iter()
        .map(|v| (v["id"].as_i64().unwrap_or(0), v))
        .collect();
    Ok(ids.iter().filter_map(|i| by.get(i).cloned()).collect())
}
