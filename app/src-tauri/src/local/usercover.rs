//! Covers the user sets by hand on the device (ticket "Cover im Gerätemodus bearbeiten"), in the
//! REST API's shapes of the server's cover endpoints (backend/audium/api/album_covers.py,
//! playlists.py): an album's own picture (`albums.custom_cover`, wins over the scanned one and is
//! never touched by a scan) and a playlist's picture or built-in design. The picture is made small
//! like the scanned ones (cover.rs); nothing is written to the music folders, nothing goes online.

use super::api::{db, not_found, ApiError};
use super::cover::Covers;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
use std::io::Cursor;

/// As the server's limit for an uploaded cover.
pub const MAX_BYTES: usize = 10_000_000;
/// A picture this big would need hundreds of MB to decode.
const MAX_PIXELS: u64 = 50_000_000;
/// The built-in designs (frontend/src/lib/coverPresets.ts).
const PRESETS: i64 = 25;

fn error(status: u16, code: &'static str, message: &str) -> ApiError {
    ApiError {
        status,
        code,
        message: message.into(),
    }
}

/// The text of a base64 picture as bytes (standard alphabet, padding optional); None if it is
/// not base64. The pages send a picture as `{"image": "<base64>"}` in the request's JSON.
fn decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in text.trim_end_matches('=').bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

#[cfg(test)]
pub fn decode_for_test(text: &str) -> Option<Vec<u8>> {
    decode(text)
}

/// The request's picture, made small and stored: its hash. 413 when it is too big, 422 when it
/// is no picture (both with codes the pages turn into a text of their own).
fn store(covers: &Covers, body: &Value) -> Result<String, ApiError> {
    let text = body.get("image").and_then(Value::as_str).unwrap_or("");
    // Before decoding: three characters in four are a byte.
    if text.len() / 4 * 3 > MAX_BYTES + 3 {
        return Err(error(413, "too_large", "the image is too big"));
    }
    let bytes = decode(text).filter(|b| !b.is_empty());
    let Some(bytes) = bytes else {
        return Err(error(422, "bad_image", "not a readable image"));
    };
    if bytes.len() > MAX_BYTES {
        return Err(error(413, "too_large", "the image is too big"));
    }
    let size = image::ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok());
    match size {
        Some((w, h)) if w as u64 * h as u64 > MAX_PIXELS => {
            Err(error(413, "too_large", "the image is too big"))
        }
        Some(_) => covers
            .store(&bytes)
            .ok_or_else(|| error(422, "bad_image", "not a readable image")),
        None => Err(error(422, "bad_image", "not a readable image")),
    }
}

fn exists(conn: &Connection, table: &str, id: i64) -> Result<(), ApiError> {
    conn.query_row(&format!("SELECT 1 FROM {table} WHERE id = ?1"), [id], |_| {
        Ok(())
    })
    .optional()
    .map_err(db)?
    .ok_or_else(|| not_found(table))
}

/// An album's cover as the page's dialog wants it: what shows now, and whether it was set by hand.
fn album_cover(conn: &Connection, id: i64) -> Result<Value, ApiError> {
    conn.query_row(
        "SELECT coalesce(custom_cover, cover), custom_cover IS NOT NULL FROM albums WHERE id = ?1",
        [id],
        |r| {
            Ok(json!({
                "cover": r.get::<_, Option<String>>(0)?,
                "custom_cover": r.get::<_, bool>(1)?,
            }))
        },
    )
    .map_err(db)
}

/// The request if it sets or removes a cover, as one change (a playlist changes its cover and
/// its version together); None for any other.
pub fn request(
    conn: &Connection,
    covers: &Covers,
    method: &str,
    path: &str,
    body: &Value,
) -> Option<Result<Value, ApiError>> {
    let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
    if !matches!(parts.as_slice(), ["albums" | "playlists", _, "cover"]) {
        return None;
    }
    let tx = match conn.unchecked_transaction() {
        Ok(tx) => tx,
        Err(e) => return Some(Err(db(e))),
    };
    let answer = handle(&tx, covers, method, &parts, body)?;
    if answer.is_ok() {
        if let Err(e) = tx.commit() {
            return Some(Err(db(e)));
        }
    }
    Some(answer)
}

fn handle(
    conn: &Connection,
    covers: &Covers,
    method: &str,
    parts: &[&str],
    body: &Value,
) -> Option<Result<Value, ApiError>> {
    let num = |s: &str, what: &str| s.parse::<i64>().map_err(|_| not_found(what));
    Some(match (method, parts) {
        ("POST", ["albums", id, "cover"]) => (|| {
            let id = num(id, "albums")?;
            exists(conn, "albums", id)?;
            let hash = store(covers, body)?;
            conn.execute(
                "UPDATE albums SET custom_cover = ?2 WHERE id = ?1",
                rusqlite::params![id, hash],
            )
            .map_err(db)?;
            album_cover(conn, id)
        })(),
        // Back to the cover of the files or the folder (what the scan found).
        ("DELETE", ["albums", id, "cover"]) => (|| {
            let id = num(id, "albums")?;
            exists(conn, "albums", id)?;
            conn.execute("UPDATE albums SET custom_cover = NULL WHERE id = ?1", [id])
                .map_err(db)?;
            album_cover(conn, id)
        })(),
        ("POST", ["playlists", id, "cover"]) => (|| {
            let id = num(id, "playlists")?;
            exists(conn, "playlists", id)?;
            let hash = store(covers, body)?;
            set_playlist(conn, id, Some(&hash), None)
        })(),
        // A built-in design (`preset`) or, with null, back to the first track's cover.
        ("PUT", ["playlists", id, "cover"]) => (|| {
            let id = num(id, "playlists")?;
            exists(conn, "playlists", id)?;
            let preset = match body.get("preset") {
                None | Some(Value::Null) => None,
                Some(v) => Some(
                    v.as_i64()
                        .filter(|n| (1..=PRESETS).contains(n))
                        .ok_or_else(|| error(422, "invalid", "no such design"))?,
                ),
            };
            set_playlist(conn, id, None, preset)
        })(),
        _ => return None,
    })
}

fn set_playlist(
    conn: &Connection,
    id: i64,
    cover: Option<&str>,
    preset: Option<i64>,
) -> Result<Value, ApiError> {
    conn.execute(
        "UPDATE playlists SET cover = ?2, cover_preset = ?3 WHERE id = ?1",
        rusqlite::params![id, cover, preset],
    )
    .map_err(db)?;
    super::own::bump(conn, id)?;
    super::own::playlist(conn, id)
}
