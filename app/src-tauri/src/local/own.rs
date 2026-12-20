//! The device's own playlists, favorites and listening history in the REST API's shapes
//! (backend/audium/api/playlists.py, personal.py). They stay on the device: no server, no other
//! users, so every playlist is the user's own and private.

use super::api::{db, not_found, ApiError, Params};
use super::scan::now_ms;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

fn bad(message: &str) -> ApiError {
    ApiError {
        status: 422,
        code: "invalid",
        message: message.into(),
    }
}

fn ids_of(body: &Value, key: &str) -> Vec<i64> {
    body.get(key)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_i64).collect())
        .unwrap_or_default()
}

const OWNER: fn() -> Value = || json!({ "id": 0, "username": "device", "display_name": "" });

pub(super) fn playlist(conn: &Connection, id: i64) -> Result<Value, ApiError> {
    conn.query_row(
        "SELECT p.id, p.name, p.description, p.version, p.created_at, p.updated_at,
            (SELECT count(*) FROM playlist_items i WHERE i.playlist_id = p.id),
            (SELECT coalesce(sum(t.duration_ms), 0) FROM playlist_items i JOIN tracks t ON t.id = i.track_id WHERE i.playlist_id = p.id),
            (SELECT coalesce(al.custom_cover, t.cover, al.cover) FROM playlist_items i JOIN tracks t ON t.id = i.track_id JOIN albums al ON al.id = t.album_id
                WHERE i.playlist_id = p.id ORDER BY i.position, i.id LIMIT 1),
            p.cover, p.cover_preset
         FROM playlists p WHERE p.id = ?1",
        [id],
        |r| {
            // Its own picture, else the first track's (the same on the server).
            let own: Option<String> = r.get(9)?;
            let preset: Option<i64> = r.get(10)?;
            let source = if own.is_some() {
                "upload"
            } else if preset.is_some() {
                "preset"
            } else {
                "auto"
            };
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "name": r.get::<_, String>(1)?,
                "description": r.get::<_, Option<String>>(2)?,
                "visibility": "private",
                "kind": "manual",
                "rule": Value::Null,
                "fill_rule": Value::Null,
                "owner": OWNER(),
                "role": "owner",
                "version": r.get::<_, i64>(3)?,
                "created_at": r.get::<_, i64>(4)?,
                "updated_at": r.get::<_, i64>(5)?,
                "item_count": r.get::<_, i64>(6)?,
                "duration_ms": r.get::<_, i64>(7)?,
                "cover": own.or(r.get::<_, Option<String>>(8)?),
                "cover_preset": preset,
                "cover_source": source,
            }))
        },
    )
    .optional()
    .map_err(db)?
    .ok_or_else(|| not_found("playlist"))
}

pub(super) fn bump(conn: &Connection, id: i64) -> Result<i64, ApiError> {
    conn.execute(
        "UPDATE playlists SET version = version + 1, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )
    .map_err(db)?;
    conn.query_row("SELECT version FROM playlists WHERE id = ?1", [id], |r| {
        r.get(0)
    })
    .map_err(db)
}

/// The playlist's item ids in their order (ties by id), without `except`.
fn item_order(conn: &Connection, playlist: i64, except: Option<i64>) -> Result<Vec<i64>, ApiError> {
    let mut stmt = conn
        .prepare("SELECT id FROM playlist_items WHERE playlist_id = ?1 AND id IS NOT ?2 ORDER BY position, id")
        .map_err(db)?;
    let rows = stmt
        .query_map(params![playlist, except], |r| r.get(0))
        .map_err(db)?;
    rows.collect::<Result<_, _>>().map_err(db)
}

/// Where new or moved items go in `order`: at the start, behind an item (404 if it is not in the
/// playlist) or at the end.
fn place(order: &[i64], after: Option<i64>, start: bool) -> Result<usize, ApiError> {
    if start {
        return Ok(0);
    }
    match after {
        Some(item) => order
            .iter()
            .position(|i| *i == item)
            .map(|i| i + 1)
            .ok_or_else(|| not_found("item")),
        None => Ok(order.len()),
    }
}

/// Numbers the items 0, 1, 2, ... in this order. A playlist is short enough to renumber whole;
/// gaps between fractions run out after a few dozen moves into the same place.
fn renumber(conn: &Connection, order: &[i64]) -> Result<(), ApiError> {
    let mut stmt = conn
        .prepare("UPDATE playlist_items SET position = ?2 WHERE id = ?1")
        .map_err(db)?;
    for (i, item) in order.iter().enumerate() {
        stmt.execute(params![item, i as f64]).map_err(db)?;
    }
    Ok(())
}

/// Adds tracks to a playlist at the start, behind an item or at the end; their item ids.
fn insert_items(
    conn: &Connection,
    playlist: i64,
    tracks: &[i64],
    after: Option<i64>,
    start: bool,
) -> Result<Vec<i64>, ApiError> {
    let mut order = item_order(conn, playlist, None)?;
    let at = place(&order, after, start)?;
    let now = now_ms();
    let mut added = vec![];
    for t in tracks {
        let exists = conn
            .query_row("SELECT 1 FROM tracks WHERE id = ?1", [t], |_| Ok(()))
            .optional()
            .map_err(db)?
            .is_some();
        if !exists {
            return Err(not_found("track"));
        }
        conn.execute(
            "INSERT INTO playlist_items (playlist_id, track_id, position, added_at) VALUES (?1, ?2, 0, ?3)",
            params![playlist, t, now],
        )
        .map_err(db)?;
        added.push(conn.last_insert_rowid());
    }
    order.splice(at..at, added.iter().copied());
    renumber(conn, &order)?;
    Ok(added)
}

pub fn handle(
    conn: &Connection,
    method: &str,
    parts: &[&str],
    p: &Params,
    body: &Value,
) -> Option<Result<Value, ApiError>> {
    let num = |s: &str| s.parse::<i64>().map_err(|_| not_found("item"));
    Some(match (method, parts) {
        ("GET", ["playlists"]) => (|| {
            let mut stmt = conn.prepare("SELECT id FROM playlists ORDER BY name COLLATE NOCASE").map_err(db)?;
            let ids: Vec<i64> = stmt.query_map([], |r| r.get(0)).map_err(db)?.collect::<Result<_, _>>().map_err(db)?;
            Ok(Value::Array(ids.into_iter().map(|id| playlist(conn, id)).collect::<Result<_, _>>()?))
        })(),
        ("POST", ["playlists"]) => (|| {
            let name = body.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| bad("a name is needed"))?;
            let now = now_ms();
            conn.execute(
                "INSERT INTO playlists (name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
                params![name, body.get("description").and_then(Value::as_str), now],
            )
            .map_err(db)?;
            let id = conn.last_insert_rowid();
            insert_items(conn, id, &ids_of(body, "track_ids"), None, false)?;
            playlist(conn, id)
        })(),
        ("GET", ["playlists", id]) => num(id).and_then(|id| playlist(conn, id)),
        ("PATCH", ["playlists", id]) => num(id).and_then(|id| {
            playlist(conn, id)?;
            if let Some(name) = body.get("name").and_then(Value::as_str).map(str::trim) {
                if name.is_empty() {
                    return Err(bad("a name is needed"));
                }
                conn.execute("UPDATE playlists SET name = ?2 WHERE id = ?1", params![id, name]).map_err(db)?;
            }
            if let Some(d) = body.get("description") {
                conn.execute("UPDATE playlists SET description = ?2 WHERE id = ?1", params![id, d.as_str()]).map_err(db)?;
            }
            bump(conn, id)?;
            playlist(conn, id)
        }),
        ("DELETE", ["playlists", id]) => num(id).and_then(|id| {
            playlist(conn, id)?;
            conn.execute("DELETE FROM playlists WHERE id = ?1", [id]).map_err(db)?;
            Ok(json!({ "ok": true }))
        }),
        ("GET", ["playlists", id, "items"]) => num(id).and_then(|id| {
            let version = playlist(conn, id)?["version"].clone();
            let limit = super::api::int(p, "limit").unwrap_or(200).clamp(1, 1000);
            let offset = super::api::int(p, "offset").unwrap_or(0).max(0);
            let total: i64 = conn.query_row("SELECT count(*) FROM playlist_items WHERE playlist_id = ?1", [id], |r| r.get(0)).map_err(db)?;
            let mut stmt = conn
                .prepare(&format!(
                    "SELECT i.id, i.added_at, {cols} FROM playlist_items i JOIN tracks t ON t.id = i.track_id
                     JOIN artists ar ON ar.id = t.artist_id JOIN albums al ON al.id = t.album_id
                     WHERE i.playlist_id = ?1 ORDER BY i.position, i.id LIMIT {limit} OFFSET {offset}",
                    cols = super::api::TRACK_COLS
                ))
                .map_err(db)?;
            let items: Vec<Value> = stmt
                .query_map([id], |r| {
                    Ok(json!({
                        "item_id": r.get::<_, i64>(0)?,
                        "added_by": Value::Null,
                        "added_at": r.get::<_, i64>(1)?,
                        "auto": false,
                        "available": true,
                        "track": super::api::track_at(r, 2)?,
                    }))
                })
                .map_err(db)?
                .collect::<Result<_, _>>()
                .map_err(db)?;
            Ok(json!({ "items": items, "total": total, "version": version }))
        }),
        ("POST", ["playlists", id, "items"]) => num(id).and_then(|id| {
            playlist(conn, id)?;
            let position = body.get("position").and_then(Value::as_str).unwrap_or("end");
            let after = body.get("after_item_id").and_then(Value::as_i64);
            let item_ids = insert_items(conn, id, &ids_of(body, "track_ids"), if position == "after" { after } else { None }, position == "start")?;
            Ok(json!({ "version": bump(conn, id)?, "item_ids": item_ids }))
        }),
        ("POST", ["playlists", id, "items", "remove"]) => num(id).and_then(|id| {
            playlist(conn, id)?;
            for item in ids_of(body, "item_ids") {
                conn.execute("DELETE FROM playlist_items WHERE id = ?1 AND playlist_id = ?2", [item, id]).map_err(db)?;
            }
            Ok(json!({ "version": bump(conn, id)? }))
        }),
        ("POST", ["playlists", id, "items", item, "move"]) => num(id).and_then(|id| {
            let item = num(item)?;
            playlist(conn, id)?;
            conn.query_row("SELECT 1 FROM playlist_items WHERE id = ?1 AND playlist_id = ?2", [item, id], |_| Ok(()))
                .optional()
                .map_err(db)?
                .ok_or_else(|| not_found("item"))?;
            // Out and in again at the new place (null: to the start), keeping its id.
            let after = body.get("after_item_id").and_then(Value::as_i64);
            let mut order = item_order(conn, id, Some(item))?;
            let at = place(&order, after, after.is_none())?;
            order.insert(at, item);
            renumber(conn, &order)?;
            Ok(json!({ "version": bump(conn, id)? }))
        }),
        ("GET", ["favorites", kind, "ids"]) => (|| {
            let mut stmt = conn.prepare("SELECT item_id FROM favorites WHERE kind = ?1 ORDER BY added_at DESC").map_err(db)?;
            let ids: Vec<i64> = stmt.query_map([kind], |r| r.get(0)).map_err(db)?.collect::<Result<_, _>>().map_err(db)?;
            Ok(json!({ "type": kind, "ids": ids }))
        })(),
        ("GET", ["favorites", kind]) => (|| {
            let limit = super::api::int(p, "limit").unwrap_or(100).clamp(1, 500);
            let offset = super::api::int(p, "offset").unwrap_or(0).max(0);
            let mut stmt = conn.prepare("SELECT item_id FROM favorites WHERE kind = ?1 ORDER BY added_at DESC, item_id DESC").map_err(db)?;
            let all: Vec<i64> = stmt.query_map([kind], |r| r.get(0)).map_err(db)?.collect::<Result<_, _>>().map_err(db)?;
            let page: Vec<i64> = all.iter().skip(offset as usize).take(limit as usize).copied().collect();
            let items = super::api::items_by_ids(conn, kind, &page)?;
            Ok(json!({ "items": items, "total": all.len(), "next_cursor": Value::Null }))
        })(),
        ("PUT", ["favorites", kind, id]) => num(id).and_then(|id| {
            if !matches!(*kind, "track" | "album" | "artist") {
                return Err(not_found("kind"));
            }
            conn.execute("INSERT OR IGNORE INTO favorites (kind, item_id, added_at) VALUES (?1, ?2, ?3)", params![kind, id, now_ms()]).map_err(db)?;
            Ok(json!({ "ok": true }))
        }),
        ("DELETE", ["favorites", kind, id]) => num(id).and_then(|id| {
            conn.execute("DELETE FROM favorites WHERE kind = ?1 AND item_id = ?2", params![kind, id]).map_err(db)?;
            Ok(json!({ "ok": true }))
        }),
        ("POST", ["history"]) => (|| {
            let track = body.get("track_id").and_then(Value::as_i64).ok_or_else(|| bad("track_id"))?;
            let duration: i64 = conn
                .query_row("SELECT duration_ms FROM tracks WHERE id = ?1", [track], |r| r.get(0))
                .optional()
                .map_err(db)?
                .ok_or_else(|| not_found("track"))?;
            let listened = cap(body.get("listened_ms").and_then(Value::as_i64).unwrap_or(0), duration);
            conn.execute(
                "INSERT INTO history (track_id, played_at, listened_ms, context) VALUES (?1, ?2, ?3, ?4)",
                params![track, now_ms(), listened, body.get("context").and_then(Value::as_str)],
            )
            .map_err(db)?;
            let id = conn.last_insert_rowid();
            // As the server, the newest HISTORY_KEPT plays: older ones go.
            conn.execute("DELETE FROM history WHERE id <= ?1", [id - HISTORY_KEPT]).map_err(db)?;
            Ok(json!({ "id": id }))
        })(),
        ("POST", ["history", id, "listened"]) => num(id).and_then(|id| {
            let ms = body.get("listened_ms").and_then(Value::as_i64).unwrap_or(0);
            // Only grows, and never longer than the track (a clock running wild).
            conn.execute(
                "UPDATE history SET listened_ms = max(listened_ms, min(?2, (SELECT duration_ms FROM tracks WHERE id = history.track_id))) WHERE id = ?1",
                params![id, ms],
            )
            .map_err(db)?;
            Ok(json!({ "ok": true }))
        }),
        ("GET", ["history", "recent"]) => recent(conn),
        ("GET", ["stats"]) => stats(conn, p),
        _ => return None,
    })
}

/// Albums and playlists played last, newest first (as /history/recent).
fn recent(conn: &Connection) -> Result<Value, ApiError> {
    let mut stmt = conn
        .prepare("SELECT context, max(played_at) AS at FROM history WHERE context LIKE 'album:%' OR context LIKE 'playlist:%' OR context = 'favorites' GROUP BY context ORDER BY at DESC LIMIT 12")
        .map_err(db)?;
    let refs: Vec<String> = stmt
        .query_map([], |r| r.get(0))
        .map_err(db)?
        .collect::<Result<_, _>>()
        .map_err(db)?;
    let mut out = vec![];
    for r in refs {
        let (kind, id) = r.split_once(':').unwrap_or((r.as_str(), ""));
        let id: Option<i64> = id.parse().ok();
        let entry = match (kind, id) {
            ("album", Some(id)) => conn
                .query_row("SELECT al.title, ar.name, coalesce(al.custom_cover, al.cover) FROM albums al JOIN artists ar ON ar.id = al.artist_id WHERE al.id = ?1", [id], |r| {
                    Ok(json!({ "type": "album", "id": id, "radio_of": Value::Null, "name": r.get::<_, String>(0)?, "subtitle": r.get::<_, String>(1)?, "cover": r.get::<_, Option<String>>(2)?, "cover_preset": Value::Null }))
                })
                .optional()
                .map_err(db)?,
            ("playlist", Some(id)) => playlist(conn, id).ok().map(|p| json!({ "type": "playlist", "id": id, "radio_of": Value::Null, "name": p["name"], "subtitle": "Playlist", "cover": p["cover"], "cover_preset": p["cover_preset"] })),
            ("favorites", _) => Some(json!({ "type": "favorites", "id": Value::Null, "radio_of": Value::Null, "name": "Lieblingssongs", "subtitle": "Playlist", "cover": Value::Null, "cover_preset": Value::Null })),
            _ => None,
        };
        out.extend(entry);
    }
    Ok(Value::Array(out))
}

/// Plays and the most played tracks, albums and artists since `since` (as /stats).
/// Plays kept, as on the server (personal.py HISTORY_RETENTION).
const HISTORY_KEPT: i64 = 10_000;

/// A play never sounds longer than its track.
fn cap(listened_ms: i64, duration_ms: i64) -> i64 {
    if duration_ms > 0 {
        listened_ms.min(duration_ms)
    } else {
        listened_ms
    }
}

fn stats(conn: &Connection, p: &Params) -> Result<Value, ApiError> {
    let since = super::api::int(p, "since");
    let from = since.unwrap_or(0);
    let (plays, listening): (i64, i64) = conn
        .query_row(
            "SELECT count(*), coalesce(sum(listened_ms), 0) FROM history WHERE played_at >= ?1",
            [from],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(db)?;
    let limit = super::api::int(p, "limit").unwrap_or(10).clamp(1, 100);
    // As the server: artists by listening time, tracks and albums by plays.
    let top = |group: &str, kind: &str, by_time: bool| -> Result<Vec<Value>, ApiError> {
        let order = if by_time {
            "ms DESC, count(*) DESC"
        } else {
            "count(*) DESC, ms DESC"
        };
        let mut stmt = conn
            .prepare(&format!(
                "SELECT {group}, count(*), coalesce(sum(h.listened_ms), 0) AS ms FROM history h JOIN tracks t ON t.id = h.track_id
                 WHERE h.played_at >= ?1 GROUP BY {group} ORDER BY {order} LIMIT {limit}"
            ))
            .map_err(db)?;
        let rows: Vec<(i64, i64, i64)> = stmt
            .query_map([from], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(db)?
            .collect::<Result<_, _>>()
            .map_err(db)?;
        let ids: Vec<i64> = rows.iter().map(|r| r.0).collect();
        let items = super::api::items_by_ids(conn, kind, &ids)?;
        Ok(rows
            .iter()
            .zip(items)
            .map(|((_, plays, ms), item)| json!({ kind: item, "plays": plays, "listening_ms": ms }))
            .collect())
    };
    Ok(json!({
        "since": since,
        "plays": plays,
        "listening_ms": listening,
        "tracks": top("t.id", "track", false)?,
        "albums": top("t.album_id", "album", false)?,
        "artists": top("t.artist_id", "artist", true)?,
    }))
}
