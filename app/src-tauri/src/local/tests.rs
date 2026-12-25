//! The local library on real files: WAV files with tags and covers, made for each test.

use super::cover::Covers;
use super::{db, scan};
use lofty::config::WriteOptions;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::tag::{ItemKey, Tag, TagType};
use std::path::{Path, PathBuf};

/// A tenth of a second of silence (16 bit mono, 44.1 kHz).
fn wav(path: &Path) {
    let samples = 4410u32;
    let data = samples * 2;
    let mut b = Vec::new();
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + data).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes()); // PCM
    b.extend_from_slice(&1u16.to_le_bytes()); // mono
    b.extend_from_slice(&44100u32.to_le_bytes());
    b.extend_from_slice(&88200u32.to_le_bytes());
    b.extend_from_slice(&2u16.to_le_bytes());
    b.extend_from_slice(&16u16.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&data.to_le_bytes());
    b.resize(b.len() + data as usize, 0);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, b).unwrap();
}

fn png(color: [u8; 3]) -> Vec<u8> {
    let img = image::RgbImage::from_pixel(40, 40, image::Rgb(color));
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

struct Song<'a> {
    title: &'a str,
    artist: &'a str,
    album_artist: Option<&'a str>,
    album: &'a str,
    track: u32,
    year: Option<u32>,
    cover: Option<Vec<u8>>,
}

fn song(path: &Path, s: Song) {
    wav(path);
    let mut tag = Tag::new(TagType::Id3v2);
    tag.set_title(s.title.into());
    tag.set_artist(s.artist.into());
    tag.set_album(s.album.into());
    tag.set_track(s.track);
    if let Some(y) = s.year {
        // ID3v2 keeps the year as the recording date (TDRC).
        tag.insert_text(ItemKey::RecordingDate, y.to_string());
    }
    if let Some(a) = s.album_artist {
        tag.insert_text(ItemKey::AlbumArtist, a.into());
    }
    if let Some(bytes) = s.cover {
        tag.push_picture(Picture::new_unchecked(
            PictureType::CoverFront,
            Some(MimeType::Png),
            None,
            bytes,
        ));
    }
    tag.save_to_path(path, WriteOptions::default()).unwrap();
}

struct Lib {
    _dir: tempfile::TempDir,
    music: PathBuf,
    conn: rusqlite::Connection,
    covers: Covers,
    cover_dir: PathBuf,
}

fn lib() -> Lib {
    let dir = tempfile::tempdir().unwrap();
    let music = dir.path().join("music");
    std::fs::create_dir_all(&music).unwrap();
    let conn = db::open(&dir.path().join("library.db")).unwrap();
    scan::add_root(&conn, &music).unwrap();
    let cover_dir = dir.path().join("covers");
    Lib {
        covers: Covers::new(cover_dir.clone()),
        cover_dir,
        music,
        conn,
        _dir: dir,
    }
}

/// Every file below `dir` with its size and modification time.
fn snapshot(dir: &Path) -> Vec<(PathBuf, u64, std::time::SystemTime)> {
    let mut out: Vec<_> = walkdir::WalkDir::new(dir)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .map(|e| {
            let m = e.metadata().unwrap();
            (e.path().to_path_buf(), m.len(), m.modified().unwrap())
        })
        .collect();
    out.sort();
    out
}

fn tracks(conn: &rusqlite::Connection) -> Vec<(String, String, String, Option<u32>)> {
    let mut stmt = conn
        .prepare(
            "SELECT t.title, ar.name, al.title, t.track_no FROM tracks t JOIN artists ar ON ar.id = t.artist_id
             JOIN albums al ON al.id = t.album_id ORDER BY t.title",
        )
        .unwrap();
    let rows = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap();
    rows.map(Result::unwrap).collect()
}

#[test]
fn the_scan_reads_tags_and_covers_and_never_writes_to_the_music() {
    let l = lib();
    let red = png([200, 30, 30]);
    song(
        &l.music.join("A/1.wav"),
        Song {
            title: "Eins",
            artist: "Anna",
            album_artist: None,
            album: "Erstes",
            track: 1,
            year: Some(1999),
            cover: Some(red.clone()),
        },
    );
    song(
        &l.music.join("A/2.wav"),
        Song {
            title: "Zwei",
            artist: "Anna feat. Ben",
            album_artist: Some("Anna"),
            album: "Erstes",
            track: 2,
            year: Some(1999),
            cover: None,
        },
    );
    song(
        &l.music.join("B/x.wav"),
        Song {
            title: "Drei",
            artist: "Ben",
            album_artist: None,
            album: "Anderes",
            track: 1,
            year: None,
            cover: None,
        },
    );
    std::fs::write(l.music.join("B/folder.jpg"), {
        let img = image::RgbImage::from_pixel(30, 30, image::Rgb([20, 200, 20]));
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Jpeg).unwrap();
        out.into_inner()
    })
    .unwrap();
    std::fs::write(l.music.join("B/notes.txt"), "not music").unwrap();
    let before = snapshot(&l.music);

    let summary = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((summary.added, summary.failed), (3, 0));
    assert_eq!(snapshot(&l.music), before, "the music folder is only read");
    assert_eq!(
        tracks(&l.conn),
        vec![
            ("Drei".into(), "Ben".into(), "Anderes".into(), Some(1)),
            ("Eins".into(), "Anna".into(), "Erstes".into(), Some(1)),
            (
                "Zwei".into(),
                "Anna feat. Ben".into(),
                "Erstes".into(),
                Some(2)
            ),
        ]
    );
    // One album "Erstes" by Anna (the album artist joins the guest's track to it).
    let albums: Vec<(String, String, Option<u32>, Option<String>)> = {
        let mut stmt = l.conn.prepare("SELECT al.title, ar.name, al.year, al.cover FROM albums al JOIN artists ar ON ar.id = al.artist_id ORDER BY al.title").unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap();
        rows.map(Result::unwrap).collect()
    };
    assert_eq!(albums.len(), 2);
    assert_eq!(
        (albums[1].0.as_str(), albums[1].1.as_str(), albums[1].2),
        ("Erstes", "Anna", Some(1999))
    );
    // Covers: the embedded one for "Erstes", folder.jpg for "Anderes", each in all sizes.
    for (_, _, _, cover) in &albums {
        let hash = cover.as_ref().expect("a cover");
        for size in super::cover::SIZES {
            assert!(l.cover_dir.join(format!("{hash}_{size}.jpg")).exists());
        }
    }
    assert_ne!(albums[0].3, albums[1].3);
    let durations: Vec<i64> = l
        .conn
        .prepare("SELECT duration_ms FROM tracks")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(
        durations.iter().all(|d| (90..=110).contains(d)),
        "{durations:?}"
    );
}

#[test]
fn only_what_changed_is_read_again_and_what_is_gone_leaves() {
    let l = lib();
    for (i, t) in ["a", "b", "c"].iter().enumerate() {
        song(
            &l.music.join(format!("{t}.wav")),
            Song {
                title: t,
                artist: "X",
                album_artist: None,
                album: "Y",
                track: i as u32 + 1,
                year: None,
                cover: None,
            },
        );
    }
    assert_eq!(scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap().added, 3);

    let again = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(
        (again.added, again.updated, again.unchanged, again.removed),
        (0, 0, 3, 0)
    );

    std::fs::remove_file(l.music.join("c.wav")).unwrap();
    // Retagged: another size (the longer title), so it is read again.
    song(
        &l.music.join("b.wav"),
        Song {
            title: "b, neu und länger",
            artist: "X",
            album_artist: None,
            album: "Y",
            track: 2,
            year: None,
            cover: None,
        },
    );
    let changed = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(
        (changed.updated, changed.removed, changed.unchanged),
        (1, 1, 1)
    );
    let titles: Vec<String> = tracks(&l.conn).into_iter().map(|t| t.0).collect();
    assert_eq!(
        titles,
        vec!["a".to_string(), "b, neu und länger".to_string()]
    );

    // A whole album gone: no empty album or artist stays. (Something else stays in the folder:
    // an empty folder counts as a share that is not mounted.)
    std::fs::write(l.music.join("notes.txt"), "kept").unwrap();
    std::fs::remove_file(l.music.join("a.wav")).unwrap();
    std::fs::remove_file(l.music.join("b.wav")).unwrap();
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    let left: (i64, i64) = l
        .conn
        .query_row(
            "SELECT (SELECT count(*) FROM albums), (SELECT count(*) FROM artists)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(left, (0, 0));
}

#[test]
fn a_folder_that_is_not_there_keeps_its_tracks_and_a_removed_one_loses_them() {
    let l = lib();
    song(
        &l.music.join("a.wav"),
        Song {
            title: "a",
            artist: "X",
            album_artist: None,
            album: "Y",
            track: 1,
            year: None,
            cover: None,
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    let moved = l.music.with_file_name("elsewhere");
    std::fs::rename(&l.music, &moved).unwrap();
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(
        scan::count(&l.conn).unwrap(),
        1,
        "a card taken out: the tracks stay"
    );
    let root: i64 = l
        .conn
        .query_row("SELECT id FROM roots", [], |r| r.get(0))
        .unwrap();
    scan::remove_root(&l.conn, root).unwrap();
    assert_eq!(scan::count(&l.conn).unwrap(), 0);
}

#[test]
fn files_without_tags_get_their_name_and_broken_ones_are_counted() {
    let l = lib();
    wav(&l.music.join("Ohne Tags.wav"));
    std::fs::write(l.music.join("kaputt.mp3"), b"not an mp3 at all").unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.added, s.failed), (1, 1));
    let t = tracks(&l.conn);
    assert_eq!(
        (t[0].0.as_str(), t[0].1.as_str(), t[0].2.as_str()),
        ("Ohne Tags", "Unknown artist", "Unknown album")
    );
}

#[test]
fn an_empty_folder_is_a_share_not_mounted_and_keeps_its_tracks() {
    let l = lib();
    song(
        &l.music.join("A/a.wav"),
        Song {
            title: "a",
            artist: "X",
            album_artist: None,
            album: "Y",
            track: 1,
            year: None,
            cover: None,
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    std::fs::remove_dir_all(l.music.join("A")).unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.removed, scan::count(&l.conn).unwrap()), (0, 1));
}

#[test]
fn a_folder_inside_or_around_another_is_not_added() {
    let l = lib();
    std::fs::create_dir_all(l.music.join("Rock")).unwrap();
    assert!(matches!(
        scan::add_root(&l.conn, &l.music.join("Rock")),
        Err(scan::AddError::Overlaps(_))
    ));
    assert!(matches!(
        scan::add_root(&l.conn, l.music.parent().unwrap()),
        Err(scan::AddError::Overlaps(_))
    ));
    // The same folder again (also written differently) is the same one.
    let again = scan::add_root(&l.conn, &l.music.join("Rock").join("..")).unwrap();
    let first: i64 = l
        .conn
        .query_row("SELECT id FROM roots", [], |r| r.get(0))
        .unwrap();
    assert_eq!(again, first);
}

#[test]
fn the_downloads_folder_is_no_music_folder() {
    let l = lib();
    let outer = l.music.parent().unwrap().to_path_buf();
    let downloads = outer.join("downloads");
    std::fs::create_dir_all(downloads.join("srv")).unwrap();
    // Inside the downloads, or around them (a parent that holds them): refused.
    for path in [downloads.join("srv"), downloads.clone(), outer.clone()] {
        assert!(
            matches!(
                scan::add_root_apart_from(&l.conn, &path, Some(&downloads)),
                Err(scan::AddError::Downloads(_))
            ),
            "{path:?}"
        );
    }
    // A folder next to them is fine.
    let other = outer.join("Sd");
    std::fs::create_dir_all(&other).unwrap();
    assert!(scan::add_root_apart_from(&l.conn, &other, Some(&downloads)).is_ok());
    // Without a downloads folder (nothing to avoid) as before.
    assert!(scan::add_root_apart_from(&l.conn, &l.music.join("."), None).is_ok());
}

#[test]
fn a_folder_that_is_gone_is_listed_as_not_reachable_and_keeps_its_tracks() {
    let l = lib();
    song(
        &l.music.join("A/a.wav"),
        Song {
            title: "a",
            artist: "X",
            album_artist: None,
            album: "Y",
            track: 1,
            year: None,
            cover: None,
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    let roots = super::list_roots(&l.conn).unwrap();
    assert_eq!(roots.len(), 1);
    assert!(roots[0].reachable);
    // A card taken out: the folder is not there, the scan skips it and nothing is lost.
    std::fs::remove_dir_all(&l.music).unwrap();
    assert!(!super::list_roots(&l.conn).unwrap()[0].reachable);
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.removed, scan::count(&l.conn).unwrap()), (0, 1));
    // And back again: reachable, the tracks are still the same ones.
    std::fs::create_dir_all(&l.music).unwrap();
    assert!(super::list_roots(&l.conn).unwrap()[0].reachable);
}

#[test]
fn a_big_folder_is_written_in_batches_and_all_of_it_arrives() {
    let l = lib();
    for i in 0..320 {
        wav(&l.music.join(format!("many/{i:03}.wav")));
    }
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.added, scan::count(&l.conn).unwrap()), (320, 320));
}

#[cfg(unix)]
#[test]
fn a_folder_that_cannot_be_read_keeps_its_tracks() {
    use std::os::unix::fs::PermissionsExt;
    let l = lib();
    song(
        &l.music.join("locked/a.wav"),
        Song {
            title: "a",
            artist: "X",
            album_artist: None,
            album: "Y",
            track: 1,
            year: None,
            cover: None,
        },
    );
    song(
        &l.music.join("open/b.wav"),
        Song {
            title: "b",
            artist: "X",
            album_artist: None,
            album: "Y",
            track: 2,
            year: None,
            cover: None,
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    std::fs::set_permissions(
        l.music.join("locked"),
        std::fs::Permissions::from_mode(0o000),
    )
    .unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    std::fs::set_permissions(
        l.music.join("locked"),
        std::fs::Permissions::from_mode(0o755),
    )
    .unwrap();
    assert_eq!((s.removed, scan::count(&l.conn).unwrap()), (0, 2));
}

// --- the library in the REST API's shapes (api.rs) ---------------------------------------------

fn get(conn: &rusqlite::Connection, path: &str, params: serde_json::Value) -> serde_json::Value {
    super::api::handle(
        conn,
        "GET",
        path,
        params.as_object().unwrap(),
        &serde_json::Value::Null,
    )
    .unwrap()
}

fn sample() -> Lib {
    let l = lib();
    song(
        &l.music.join("A/1.wav"),
        Song {
            title: "Morgen",
            artist: "Anna",
            album_artist: None,
            album: "Erstes",
            track: 1,
            year: Some(1999),
            cover: Some(png([1, 2, 3])),
        },
    );
    song(
        &l.music.join("A/2.wav"),
        Song {
            title: "Abend",
            artist: "Anna",
            album_artist: None,
            album: "Erstes",
            track: 2,
            year: Some(1999),
            cover: None,
        },
    );
    song(
        &l.music.join("B/1.wav"),
        Song {
            title: "Beat",
            artist: "Ben",
            album_artist: None,
            album: "Zweites",
            track: 1,
            year: Some(2005),
            cover: None,
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    l
}

#[test]
fn albums_artists_and_tracks_come_as_the_server_gives_them() {
    let l = sample();
    let albums = get(
        &l.conn,
        "/albums",
        serde_json::json!({ "sort": "title", "limit": 10 }),
    );
    assert_eq!(albums["total"], 2);
    assert_eq!(albums["next_cursor"], serde_json::Value::Null);
    let first = &albums["items"][0];
    assert_eq!(
        (
            first["title"].as_str(),
            first["artist"].as_str(),
            first["year"].as_i64(),
            first["track_count"].as_i64()
        ),
        (Some("Erstes"), Some("Anna"), Some(1999), Some(2))
    );
    assert!(first["cover"].is_string());

    let detail = get(
        &l.conn,
        &format!("/albums/{}", first["id"]),
        serde_json::json!({}),
    );
    let titles: Vec<&str> = detail["tracks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles, vec!["Morgen", "Abend"], "in track order");
    let t = &detail["tracks"][0];
    for key in [
        "id",
        "artist_id",
        "album_id",
        "duration_ms",
        "artists",
        "path",
        // The mixed library puts the tracks among the server's by the time they were added.
        "added_at",
    ] {
        assert!(!t[key].is_null(), "{key}");
    }
    assert_eq!(t["codec"], "pcm");

    let by_year = get(
        &l.conn,
        "/albums",
        serde_json::json!({ "sort": "year", "order": "desc" }),
    );
    assert_eq!(by_year["items"][0]["title"], "Zweites");

    let anna = get(&l.conn, "/artists", serde_json::json!({ "q": "ann" }));
    assert_eq!(
        (
            anna["total"].as_i64(),
            anna["items"][0]["album_count"].as_i64(),
            anna["items"][0]["track_count"].as_i64()
        ),
        (Some(1), Some(1), Some(2))
    );

    let tracks = get(
        &l.conn,
        "/tracks",
        serde_json::json!({ "sort": "title", "offset": 1, "limit": 1 }),
    );
    assert_eq!(
        (
            tracks["total"].as_i64(),
            tracks["items"][0]["title"].as_str()
        ),
        (Some(3), Some("Beat"))
    );
}

#[test]
fn search_ids_first_and_by_ids_work_as_on_the_server() {
    let l = sample();
    let found = get(
        &l.conn,
        "/search",
        serde_json::json!({ "q": "be", "limit": 24 }),
    );
    assert_eq!(
        found["tracks"][0]["title"], "Beat",
        "names that begin with it first"
    );
    assert_eq!(found["artists"][0]["name"], "Ben");
    assert_eq!(found["albums"].as_array().unwrap().len(), 1);
    assert_eq!(
        get(&l.conn, "/search", serde_json::json!({ "q": "" }))["tracks"],
        serde_json::json!([])
    );
    // A percent sign is a letter, not "anything".
    assert_eq!(
        get(&l.conn, "/search", serde_json::json!({ "q": "%" }))["tracks"],
        serde_json::json!([])
    );

    let ids: Vec<i64> = get(
        &l.conn,
        "/tracks/ids",
        serde_json::json!({ "sort": "title" }),
    )
    .as_array()
    .unwrap()
    .iter()
    .map(|v| v.as_i64().unwrap())
    .collect();
    assert_eq!(ids.len(), 3);
    let back = get(
        &l.conn,
        "/tracks/by-ids",
        serde_json::json!({ "ids": [ids[2], ids[0]] }),
    );
    assert_eq!(
        back.as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_i64().unwrap())
            .collect::<Vec<_>>(),
        vec![ids[2], ids[0]],
        "in the order asked for"
    );
    assert_eq!(
        get(
            &l.conn,
            "/tracks/first",
            serde_json::json!({ "sort": "title" })
        )["title"],
        "Abend"
    );
    let letters = get(&l.conn, "/albums/letters", serde_json::json!({}));
    assert_eq!(
        letters,
        serde_json::json!([{ "letter": "E", "offset": 0 }, { "letter": "Z", "offset": 1 }])
    );
}

#[test]
fn what_a_device_cannot_answer_is_not_found() {
    let l = sample();
    let err = super::api::handle(
        &l.conn,
        "GET",
        "/tracks/1/similar",
        &Default::default(),
        &serde_json::Value::Null,
    )
    .unwrap_err();
    assert_eq!((err.status, err.code), (404, "not_found"));
    assert_eq!(
        super::api::handle(
            &l.conn,
            "GET",
            "/albums/999",
            &Default::default(),
            &serde_json::Value::Null
        )
        .unwrap_err()
        .status,
        404
    );
    assert_eq!(
        super::api::handle(
            &l.conn,
            "POST",
            "/albums",
            &Default::default(),
            &serde_json::Value::Null
        )
        .unwrap_err()
        .status,
        404
    );
}

#[test]
fn filters_sorts_and_letters_agree_with_the_list() {
    let l = lib();
    song(
        &l.music.join("1.wav"),
        Song {
            title: "Alpha",
            artist: "Zora",
            album_artist: None,
            album: "Morgen",
            track: 1,
            year: Some(2001),
            cover: None,
        },
    );
    song(
        &l.music.join("2.wav"),
        Song {
            title: "Beta",
            artist: "Anton",
            album_artist: None,
            album: "Zeit",
            track: 1,
            year: Some(1990),
            cover: None,
        },
    );
    song(
        &l.music.join("3.wav"),
        Song {
            title: "Gast",
            artist: "Zora",
            album_artist: Some("Anton"),
            album: "Zeit",
            track: 2,
            year: Some(1990),
            cover: None,
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();

    // Albums by artist: Anton's "Zeit" first; the letters follow that order, not the titles.
    let by_artist = get(&l.conn, "/albums", serde_json::json!({ "sort": "artist" }));
    assert_eq!(by_artist["items"][0]["title"], "Zeit");
    assert_eq!(
        get(
            &l.conn,
            "/albums/letters",
            serde_json::json!({ "sort": "artist" })
        ),
        serde_json::json!([{ "letter": "A", "offset": 0 }, { "letter": "Z", "offset": 1 }])
    );
    // A filter narrows both.
    let filtered = get(&l.conn, "/albums", serde_json::json!({ "q": "morg" }));
    assert_eq!(filtered["total"], 1);
    assert_eq!(
        get(
            &l.conn,
            "/albums/letters",
            serde_json::json!({ "q": "morg" })
        ),
        serde_json::json!([{ "letter": "M", "offset": 0 }])
    );

    let zora = get(
        &l.conn,
        "/artists",
        serde_json::json!({ "q": "zora", "role": "all" }),
    )["items"][0]["id"]
        .as_i64()
        .unwrap();
    let anton = get(&l.conn, "/artists", serde_json::json!({ "q": "anton" }))["items"][0]["id"]
        .as_i64()
        .unwrap();
    // Album artists only by default (as the server): Zora has an album too, so both are there.
    assert_eq!(get(&l.conn, "/artists", serde_json::json!({}))["total"], 2);
    assert_eq!(
        get(&l.conn, &format!("/artists/{anton}"), serde_json::json!({}))["track_count"],
        1
    );
    // Zora's tracks: her own and the guest track on Anton's album; Zora appears on "Zeit".
    let ids = get(
        &l.conn,
        "/tracks/ids",
        serde_json::json!({ "artist_id": zora }),
    );
    assert_eq!(ids.as_array().unwrap().len(), 2);
    let appears = get(
        &l.conn,
        "/albums",
        serde_json::json!({ "appears_on": zora }),
    );
    assert_eq!(appears["items"][0]["title"], "Zeit");
    // Anton's tracks: his album's, including the guest's.
    assert_eq!(
        get(
            &l.conn,
            "/tracks",
            serde_json::json!({ "artist_id": anton })
        )["total"],
        2
    );

    let added = get(
        &l.conn,
        "/tracks",
        serde_json::json!({ "sort": "added", "limit": 1 }),
    );
    assert_eq!(added["total"], 3);
    assert_eq!(
        get(&l.conn, "/tracks/letters", serde_json::json!({})),
        serde_json::json!([{ "letter": "A", "offset": 0 }, { "letter": "B", "offset": 1 }, { "letter": "G", "offset": 2 }])
    );
}

/// The query plan of a list's page, as the API runs it (api::page_sql): big libraries (100,000
/// tracks) stay fast only if these use indexes instead of reading every track. Deterministic,
/// unlike a timing.
fn plan(conn: &rusqlite::Connection, list: &str, params: serde_json::Value) -> String {
    let (sql, args) = super::api::page_sql(list, params.as_object().unwrap());
    let mut stmt = conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
    let rows = stmt
        .query_map(rusqlite::params_from_iter(args), |r| r.get::<_, String>(3))
        .unwrap();
    rows.map(Result::unwrap).collect::<Vec<_>>().join(" | ")
}

#[test]
fn the_busy_queries_use_indexes() {
    let l = sample();
    let artist = plan(&l.conn, "tracks", serde_json::json!({ "artist_id": 1 }));
    assert!(!artist.contains("SCAN t "), "an artist's tracks: {artist}");
    let added = plan(&l.conn, "tracks", serde_json::json!({ "sort": "added" }));
    assert!(
        added.contains("tracks_added"),
        "recently added tracks: {added}"
    );
    let albums = plan(&l.conn, "albums", serde_json::json!({ "sort": "added" }));
    assert!(
        albums.contains("albums_added"),
        "recently added albums: {albums}"
    );
    let titles = plan(&l.conn, "tracks", serde_json::json!({}));
    assert!(
        titles.contains("tracks_title"),
        "all tracks by title: {titles}"
    );
    // A track deleted (a folder removed): its playlist items and plays found by index.
    for table in ["playlist_items", "history"] {
        let mut stmt = l
            .conn
            .prepare(&format!(
                "EXPLAIN QUERY PLAN DELETE FROM {table} WHERE track_id = ?1"
            ))
            .unwrap();
        let p: Vec<String> = stmt
            .query_map([1], |r| r.get(3))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert!(p.join(" ").contains("USING"), "{table} by track: {p:?}");
    }
}

// --- the device's own playlists, favorites and history (own.rs) -------------------------------

fn call(
    conn: &rusqlite::Connection,
    method: &str,
    path: &str,
    body: serde_json::Value,
) -> serde_json::Value {
    super::api::handle(conn, method, path, &Default::default(), &body).unwrap()
}

fn track_ids(conn: &rusqlite::Connection) -> Vec<i64> {
    get(conn, "/tracks/ids", serde_json::json!({ "sort": "title" }))
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_i64().unwrap())
        .collect()
}

#[test]
fn a_playlist_is_made_filled_reordered_and_deleted_on_the_device() {
    let l = sample();
    let t = track_ids(&l.conn); // Abend, Beat, Morgen
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "Mein Mix", "track_ids": [t[0], t[1]] }),
    );
    let id = p["id"].as_i64().unwrap();
    assert_eq!(
        (
            p["item_count"].as_i64(),
            p["role"].as_str(),
            p["kind"].as_str()
        ),
        (Some(2), Some("owner"), Some("manual"))
    );

    let added = call(
        &l.conn,
        "POST",
        &format!("/playlists/{id}/items"),
        serde_json::json!({ "track_ids": [t[2]], "position": "start" }),
    );
    assert!(added["version"].as_i64().unwrap() > p["version"].as_i64().unwrap());
    let titles = |conn: &rusqlite::Connection| -> Vec<String> {
        get(
            conn,
            &format!("/playlists/{id}/items"),
            serde_json::json!({}),
        )["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["track"]["title"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(titles(&l.conn), vec!["Morgen", "Abend", "Beat"]);

    // "Beat" to the very start, then "Morgen" behind "Abend".
    let items = get(
        &l.conn,
        &format!("/playlists/{id}/items"),
        serde_json::json!({}),
    )["items"]
        .clone();
    let item = |n: usize| items[n]["item_id"].as_i64().unwrap();
    call(
        &l.conn,
        "POST",
        &format!("/playlists/{id}/items/{}/move", item(2)),
        serde_json::json!({ "after_item_id": null }),
    );
    assert_eq!(titles(&l.conn), vec!["Beat", "Morgen", "Abend"]);
    call(
        &l.conn,
        "POST",
        &format!("/playlists/{id}/items/{}/move", item(0)),
        serde_json::json!({ "after_item_id": item(1) }),
    );
    assert_eq!(titles(&l.conn), vec!["Beat", "Abend", "Morgen"]);

    call(
        &l.conn,
        "POST",
        &format!("/playlists/{id}/items/remove"),
        serde_json::json!({ "item_ids": [item(1)] }),
    );
    assert_eq!(titles(&l.conn), vec!["Beat", "Morgen"]);
    assert_eq!(
        call(
            &l.conn,
            "PATCH",
            &format!("/playlists/{id}"),
            serde_json::json!({ "name": "Neu" })
        )["name"],
        "Neu"
    );
    assert_eq!(
        get(&l.conn, "/playlists", serde_json::json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );
    call(
        &l.conn,
        "DELETE",
        &format!("/playlists/{id}"),
        serde_json::json!({}),
    );
    assert_eq!(
        get(&l.conn, "/playlists", serde_json::json!({})),
        serde_json::json!([])
    );
    assert_eq!(
        super::api::handle(
            &l.conn,
            "POST",
            "/playlists",
            &Default::default(),
            &serde_json::json!({ "name": " " })
        )
        .unwrap_err()
        .status,
        422
    );
}

#[test]
fn favorites_and_history_stay_on_the_device() {
    let l = sample();
    let t = track_ids(&l.conn);
    call(
        &l.conn,
        "PUT",
        &format!("/favorites/track/{}", t[1]),
        serde_json::json!(null),
    );
    call(
        &l.conn,
        "PUT",
        &format!("/favorites/track/{}", t[1]),
        serde_json::json!(null),
    ); // twice is once
    assert_eq!(
        get(&l.conn, "/favorites/track/ids", serde_json::json!({}))["ids"],
        serde_json::json!([t[1]])
    );
    let page = get(&l.conn, "/favorites/track", serde_json::json!({}));
    assert_eq!(
        (page["total"].as_i64(), page["items"][0]["title"].as_str()),
        (Some(1), Some("Beat"))
    );
    call(
        &l.conn,
        "DELETE",
        &format!("/favorites/track/{}", t[1]),
        serde_json::json!(null),
    );
    assert_eq!(
        get(&l.conn, "/favorites/track/ids", serde_json::json!({}))["ids"],
        serde_json::json!([])
    );

    let album = get(&l.conn, "/albums", serde_json::json!({ "sort": "title" }))["items"][0]["id"]
        .as_i64()
        .unwrap();
    let play = call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": t[2], "listened_ms": 1000, "context": format!("album:{album}") }),
    );
    call(
        &l.conn,
        "POST",
        &format!("/history/{}/listened", play["id"]),
        serde_json::json!({ "listened_ms": 5000 }),
    );
    let recent = get(&l.conn, "/history/recent", serde_json::json!({}));
    assert_eq!(
        (recent[0]["type"].as_str(), recent[0]["id"].as_i64()),
        (Some("album"), Some(album))
    );
    // The sample's tracks last 100 ms: a play counts at most that long (as on the server).
    let stats = get(&l.conn, "/stats", serde_json::json!({}));
    assert_eq!(
        (stats["plays"].as_i64(), stats["listening_ms"].as_i64()),
        (Some(1), Some(100))
    );
    assert_eq!(stats["tracks"][0]["track"]["title"], "Morgen");
}

#[test]
fn a_track_that_is_gone_leaves_its_playlists_and_history() {
    let l = sample();
    let t = track_ids(&l.conn);
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "X", "track_ids": t }),
    );
    call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": t[1] }),
    );
    call(
        &l.conn,
        "PUT",
        &format!("/favorites/track/{}", t[1]),
        serde_json::json!({}),
    );
    std::fs::remove_dir_all(l.music.join("B")).unwrap(); // "Beat"
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(
        get(
            &l.conn,
            &format!("/playlists/{}", p["id"]),
            serde_json::json!({})
        )["item_count"],
        2
    );
    assert_eq!(get(&l.conn, "/stats", serde_json::json!({}))["plays"], 0);
    // Its favorite went with it: no count of a track that is not there.
    assert_eq!(
        get(&l.conn, "/favorites/track/ids", serde_json::json!({}))["ids"],
        serde_json::json!([])
    );
    assert_eq!(
        get(&l.conn, "/favorites/track", serde_json::json!({}))["total"],
        0
    );
}

/// A playlist with every track, one play and a favorite of `fav`: what a move must keep.
fn keep_these(l: &Lib, fav: i64) -> i64 {
    let t = track_ids(&l.conn);
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "X", "track_ids": t }),
    );
    call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": fav }),
    );
    call(
        &l.conn,
        "PUT",
        &format!("/favorites/track/{fav}"),
        serde_json::json!({}),
    );
    p["id"].as_i64().unwrap()
}

fn kept(l: &Lib, playlist: i64, fav: i64) {
    assert_eq!(
        get(
            &l.conn,
            &format!("/playlists/{playlist}"),
            serde_json::json!({})
        )["item_count"],
        3
    );
    assert_eq!(get(&l.conn, "/stats", serde_json::json!({}))["plays"], 1);
    assert_eq!(
        get(&l.conn, "/favorites/track/ids", serde_json::json!({}))["ids"],
        serde_json::json!([fav])
    );
}

#[test]
fn a_moved_or_renamed_file_keeps_its_id_playlists_favorites_and_plays() {
    let l = sample();
    let before = track_ids(&l.conn); // Abend, Beat, Morgen
    let beat = before[1];
    let playlist = keep_these(&l, beat);

    // Into another folder, and renamed
    std::fs::create_dir_all(l.music.join("Sorted/Ben")).unwrap();
    std::fs::rename(
        l.music.join("B/1.wav"),
        l.music.join("Sorted/Ben/01 Beat.wav"),
    )
    .unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(
        (s.added, s.removed, s.updated),
        (0, 0, 1),
        "a move, not a new track"
    );
    assert_eq!(track_ids(&l.conn), before);
    let path: String = l
        .conn
        .query_row("SELECT path FROM tracks WHERE id = ?1", [beat], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(path.ends_with("01 Beat.wav"), "{path}");
    kept(&l, playlist, beat);

    // Renamed in place, a second time
    std::fs::rename(
        l.music.join("Sorted/Ben/01 Beat.wav"),
        l.music.join("Sorted/Ben/beat.wav"),
    )
    .unwrap();
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(track_ids(&l.conn), before);
    kept(&l, playlist, beat);
    assert_eq!(scan::count(&l.conn).unwrap(), 3);
}

#[test]
fn a_file_moved_to_another_music_folder_keeps_its_id() {
    let l = sample();
    let before = track_ids(&l.conn);
    let beat = before[1];
    let playlist = keep_these(&l, beat);
    let other = l.music.with_file_name("more");
    std::fs::create_dir_all(&other).unwrap();
    std::fs::write(other.join("notes.txt"), "a folder with something in it").unwrap();
    scan::add_root(&l.conn, &other).unwrap();
    std::fs::rename(l.music.join("B/1.wav"), other.join("beat.wav")).unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.added, s.removed), (0, 0));
    assert_eq!(track_ids(&l.conn), before);
    kept(&l, playlist, beat);
}

#[test]
fn a_copy_is_a_new_track_and_a_deleted_file_still_leaves() {
    let l = sample();
    let before = track_ids(&l.conn);
    // A copy next to the original: both stay, the copy is new
    std::fs::copy(l.music.join("B/1.wav"), l.music.join("B/copy.wav")).unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.added, s.removed), (1, 0));
    assert!(
        track_ids(&l.conn).len() == 4 && before.iter().all(|id| track_ids(&l.conn).contains(id))
    );
    // Deleted, with no file like it anywhere: gone as before
    std::fs::remove_file(l.music.join("A/2.wav")).unwrap();
    let s = scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!((s.added, s.removed), (0, 1));
    assert!(!track_ids(&l.conn).contains(&before[0]));
}

fn id_of(conn: &rusqlite::Connection, title: &str) -> i64 {
    conn.query_row("SELECT id FROM tracks WHERE title = ?1", [title], |r| {
        r.get(0)
    })
    .unwrap()
}

#[test]
fn a_folder_removed_and_added_again_gets_its_playlists_favorites_and_plays_back() {
    let l = sample();
    let beat = id_of(&l.conn, "Beat");
    let playlist = keep_these(&l, beat);
    let order = order_of(&l.conn, playlist);
    let album: i64 = l
        .conn
        .query_row("SELECT album_id FROM tracks WHERE id = ?1", [beat], |r| {
            r.get(0)
        })
        .unwrap();
    call(
        &l.conn,
        "PUT",
        &format!("/favorites/album/{album}"),
        serde_json::json!({}),
    );
    let root: i64 = l
        .conn
        .query_row("SELECT id FROM roots", [], |r| r.get(0))
        .unwrap();

    scan::remove_root(&l.conn, root).unwrap();
    assert_eq!(scan::count(&l.conn).unwrap(), 0);
    assert_eq!(order_of(&l.conn, playlist), Vec::<String>::new());
    assert_eq!(get(&l.conn, "/stats", serde_json::json!({}))["plays"], 0);

    scan::add_root(&l.conn, &l.music).unwrap();
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    let beat = id_of(&l.conn, "Beat");
    kept(&l, playlist, beat);
    assert_eq!(order_of(&l.conn, playlist), order, "the same places");
    let album: i64 = l
        .conn
        .query_row("SELECT album_id FROM tracks WHERE id = ?1", [beat], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(
        get(&l.conn, "/favorites/album/ids", serde_json::json!({}))["ids"],
        serde_json::json!([album])
    );
    // Given back once: a scan after that finds nothing more to give.
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    kept(&l, playlist, beat);
    let left: i64 = l
        .conn
        .query_row("SELECT count(*) FROM removed_tracks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(left, 0);
}

#[test]
fn a_removed_folder_keeps_nothing_of_tracks_nobody_used() {
    let l = sample();
    let root: i64 = l
        .conn
        .query_row("SELECT id FROM roots", [], |r| r.get(0))
        .unwrap();
    scan::remove_root(&l.conn, root).unwrap();
    let kept: i64 = l
        .conn
        .query_row("SELECT count(*) FROM removed_tracks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(kept, 0);
}

fn order_of(conn: &rusqlite::Connection, playlist: i64) -> Vec<String> {
    get(
        conn,
        &format!("/playlists/{playlist}/items"),
        serde_json::json!({}),
    )["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["track"]["title"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn moving_to_the_start_again_and_again_keeps_the_order() {
    let l = sample();
    let t = track_ids(&l.conn); // Abend, Beat, Morgen
    let id = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "X", "track_ids": t }),
    )["id"]
        .as_i64()
        .unwrap();
    let items: Vec<i64> = get(
        &l.conn,
        &format!("/playlists/{id}/items"),
        serde_json::json!({}),
    )["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["item_id"].as_i64().unwrap())
        .collect();
    let to_start = |item: i64| {
        call(
            &l.conn,
            "POST",
            &format!("/playlists/{id}/items/{item}/move"),
            serde_json::json!({ "after_item_id": null }),
        )
    };
    to_start(items[2]);
    assert_eq!(order_of(&l.conn, id), ["Morgen", "Abend", "Beat"]);
    to_start(items[0]);
    assert_eq!(order_of(&l.conn, id), ["Abend", "Morgen", "Beat"]);
    to_start(items[2]);
    assert_eq!(order_of(&l.conn, id), ["Morgen", "Abend", "Beat"]);
    // Many times into the same place: no gap runs out.
    for _ in 0..100 {
        to_start(items[1]);
        to_start(items[0]);
    }
    assert_eq!(order_of(&l.conn, id), ["Abend", "Beat", "Morgen"]);
    // Added at the start after all that: really first.
    call(
        &l.conn,
        "POST",
        &format!("/playlists/{id}/items"),
        serde_json::json!({ "track_ids": [t[2]], "position": "start" }),
    );
    assert_eq!(order_of(&l.conn, id), ["Morgen", "Abend", "Beat", "Morgen"]);
    // Behind an item that is not in the playlist: an error, and nothing moved.
    let err = super::api::handle(
        &l.conn,
        "POST",
        &format!("/playlists/{id}/items/{}/move", items[1]),
        &Default::default(),
        &serde_json::json!({ "after_item_id": 999 }),
    )
    .unwrap_err();
    assert_eq!(err.status, 404);
    assert_eq!(order_of(&l.conn, id), ["Morgen", "Abend", "Beat", "Morgen"]);
}

#[test]
fn a_change_that_fails_leaves_nothing_half_done() {
    let l = sample();
    let t = track_ids(&l.conn);
    let err = super::api::handle(
        &l.conn,
        "POST",
        "/playlists",
        &Default::default(),
        &serde_json::json!({ "name": "X", "track_ids": [t[0], 999] }),
    )
    .unwrap_err();
    assert_eq!(err.status, 404);
    assert_eq!(
        get(&l.conn, "/playlists", serde_json::json!({})),
        serde_json::json!([])
    );
}

#[test]
fn statistics_count_as_on_the_server() {
    let l = sample();
    let t = track_ids(&l.conn);
    // A clock running wild: never longer than the track (the sample's tracks are short).
    let play = call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": t[0], "listened_ms": 3_600_000, "context": "favorites" }),
    );
    call(
        &l.conn,
        "POST",
        &format!("/history/{}/listened", play["id"]),
        serde_json::json!({ "listened_ms": 7_200_000 }),
    );
    call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": t[1], "listened_ms": 10 }),
    );
    call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": t[1], "listened_ms": 10 }),
    );
    let duration = get(&l.conn, &format!("/tracks/{}", t[0]), serde_json::json!({}))["duration_ms"]
        .as_i64()
        .unwrap();
    let stats = get(&l.conn, "/stats", serde_json::json!({ "limit": 1 }));
    assert_eq!(stats["listening_ms"], duration + 20);
    assert_eq!(stats["tracks"].as_array().unwrap().len(), 1);
    assert_eq!(stats["tracks"][0]["track"]["id"], t[1]); // by plays
                                                         // "Favorite songs" played: in the recently played, named as on the server.
    let recent = get(&l.conn, "/history/recent", serde_json::json!({}));
    assert_eq!(
        (
            recent[0]["type"].as_str(),
            recent[0]["name"].as_str(),
            recent[0]["subtitle"].as_str()
        ),
        (Some("favorites"), Some("Lieblingssongs"), Some("Playlist"))
    );
}

// --- downloads from a server (downloads.rs) ----------------------------------------------------

mod downloading {
    use super::super::downloads::{self, Job, Outcome};
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    /// The bytes of a "track" of the test server.
    fn audio(id: i64) -> Vec<u8> {
        (0..1000u32).map(|i| (i as i64 * 7 + id) as u8).collect()
    }

    /// A small server like audium's stream: the original with ranges, 401 for a wrong token, 404
    /// for track 404, and for track 13 the first answer breaks off after 400 bytes.
    fn server() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let mut broke = false;
            let mut missing_once = true;
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let (mut auth, mut range) = (String::new(), None::<usize>);
                loop {
                    let mut h = String::new();
                    reader.read_line(&mut h).unwrap();
                    let h = h.trim_end().to_string();
                    if h.is_empty() {
                        break;
                    }
                    let lower = h.to_ascii_lowercase();
                    if lower.starts_with("authorization:") {
                        auth = h[14..].trim().to_string();
                    }
                    if let Some(r) = lower.strip_prefix("range: bytes=") {
                        range = r.trim_end_matches('-').parse().ok();
                    }
                }
                let id: i64 = line
                    .split('/')
                    .nth(4)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0);
                let reply = |stream: &mut std::net::TcpStream, head: String, body: &[u8]| {
                    let _ = stream.write_all(head.as_bytes());
                    let _ = stream.write_all(body);
                };
                if auth != "Bearer good" {
                    reply(&mut stream, "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(), b"");
                    continue;
                }
                if line.starts_with("GET /api/v1/artists/") {
                    // An artist: 7 has a picture (cover "ab12"), 8 none, 9 is not found.
                    let artist: i64 = line
                        .split(' ')
                        .nth(1)
                        .and_then(|p| p.rsplit('/').next())
                        .and_then(|n| n.parse().ok())
                        .unwrap_or(0);
                    let (code, body) = match artist {
                        7 => ("200 OK", r#"{"id":7,"cover":"ab12"}"#),
                        8 => ("200 OK", r#"{"id":8,"cover":null}"#),
                        _ => ("404 Not Found", ""),
                    };
                    reply(
                        &mut stream,
                        format!("HTTP/1.1 {code}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()),
                        body.as_bytes(),
                    );
                    continue;
                }
                if id == 405 && missing_once {
                    // The server's share was away for a moment.
                    missing_once = false;
                    reply(
                        &mut stream,
                        "HTTP/1.1 404 Not Found
Content-Length: 0
Connection: close

"
                        .into(),
                        b"",
                    );
                    continue;
                }
                if id == 404 {
                    reply(
                        &mut stream,
                        "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                            .into(),
                        b"",
                    );
                    continue;
                }
                let body = audio(id);
                if range.is_some_and(|r| r >= body.len()) {
                    reply(
                        &mut stream,
                        format!(
                            "HTTP/1.1 416 Range Not Satisfiable
Content-Range: bytes */{}
Content-Length: 0
Connection: close

",
                            body.len()
                        ),
                        b"",
                    );
                    continue;
                }
                // Track 14: a server that ignores ranges and sends it all.
                let range = if id == 14 { None } else { range };
                let from = range.unwrap_or(0);
                let rest = &body[from..];
                let head = if range.is_some() {
                    format!("HTTP/1.1 206 Partial Content\r\nContent-Type: audio/mpeg\r\nContent-Length: {}\r\nContent-Range: bytes {from}-{}/{}\r\nConnection: close\r\n\r\n", rest.len(), body.len() - 1, body.len())
                } else {
                    format!("HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", rest.len())
                };
                if id == 13 && !broke {
                    broke = true;
                    reply(&mut stream, head, &rest[..400]);
                    continue; // closed: 600 bytes missing
                }
                reply(&mut stream, head, rest);
            }
        });
        addr
    }

    struct Setup {
        _tmp: tempfile::TempDir,
        conn: rusqlite::Connection,
        dir: std::path::PathBuf,
        server: String,
        client: reqwest::blocking::Client,
    }

    fn setup() -> Setup {
        let tmp = tempfile::tempdir().unwrap();
        let conn = super::super::db::open(&tmp.path().join("library.db")).unwrap();
        let dir = tmp.path().join("downloads");
        Setup {
            conn,
            dir,
            server: server(),
            client: downloads::client(),
            _tmp: tmp,
        }
    }

    fn track(id: i64) -> serde_json::Value {
        serde_json::json!({ "id": id, "title": format!("T{id}"), "duration_ms": 1000 })
    }

    /// Loads the queued files of the set up server, as the worker does; their outcomes.
    fn load_all(s: &Setup, token: &str) -> Vec<(i64, Outcome)> {
        let queued: Vec<(i64, String)> = s
            .conn
            .prepare("SELECT track_id, url FROM downloads WHERE state = 'queued' ORDER BY track_id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        queued
            .into_iter()
            .map(|(id, url)| {
                let job = Job {
                    server: &s.server,
                    token,
                    id,
                    url: &url,
                };
                (
                    id,
                    downloads::load(&s.client, &s.conn, &s.dir, &job, &mut |_| {}),
                )
            })
            .collect()
    }

    fn state(s: &Setup) -> serde_json::Value {
        downloads::state(&s.conn, &s.server).unwrap()
    }

    fn file_of(s: &Setup, id: i64) -> Option<std::path::PathBuf> {
        let file: Option<String> = s
            .conn
            .query_row(
                "SELECT file FROM downloads WHERE track_id = ?1",
                [id],
                |r| r.get(0),
            )
            .ok()
            .flatten();
        file.map(|f| s.dir.join(f))
    }

    #[test]
    fn an_album_is_loaded_into_the_apps_own_folder() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({ "title": "A" }),
            &[track(1), track(2)],
            "format=raw",
        )
        .unwrap();
        assert_eq!(
            state(&s)["tracks"],
            serde_json::json!({ "1": "queued", "2": "queued" })
        );
        assert_eq!(
            load_all(&s, "good"),
            vec![(1, Outcome::Done), (2, Outcome::Done)]
        );
        let file = file_of(&s, 1).unwrap();
        assert!(file.starts_with(&s.dir), "in the app's folder: {file:?}");
        assert_eq!(file.extension().unwrap(), "mp3");
        assert_eq!(std::fs::read(&file).unwrap(), audio(1));
        let st = state(&s);
        assert_eq!(
            st["sets"][0],
            serde_json::json!({ "kind": "album", "ref": "7", "tracks": 2, "done": 2, "failed": 0 })
        );
        assert_eq!(st["bytes"], 2000);
    }

    #[test]
    fn a_track_stays_while_a_set_holds_it() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[track(1), track(2)],
            "format=raw",
        )
        .unwrap();
        downloads::add_set(
            &s.conn,
            &s.server,
            "playlist",
            "3",
            &serde_json::json!({}),
            &[track(2)],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        let shared = file_of(&s, 2).unwrap();
        downloads::remove_set(&s.conn, &s.dir, &s.server, "album", "7").unwrap();
        assert!(
            file_of(&s, 1).is_none() && shared.exists(),
            "only the album's own track goes"
        );
        // The playlist lost the track meanwhile: listed anew without it, its file goes.
        downloads::add_set(
            &s.conn,
            &s.server,
            "playlist",
            "3",
            &serde_json::json!({}),
            &[],
            "format=raw",
        )
        .unwrap();
        downloads::prune(&s.conn, &s.dir).unwrap();
        assert!(!shared.exists());
        assert_eq!(state(&s)["tracks"], serde_json::json!({}));
    }

    #[test]
    fn a_broken_download_goes_on_where_it_stopped() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "track",
            "13",
            &serde_json::json!({}),
            &[track(13)],
            "format=raw",
        )
        .unwrap();
        assert_eq!(load_all(&s, "good"), vec![(13, Outcome::Retry)]);
        assert!(file_of(&s, 13).is_none());
        // The worker queues it again; the next try asks for the rest only.
        assert_eq!(load_all(&s, "good"), vec![(13, Outcome::Done)]);
        assert_eq!(std::fs::read(file_of(&s, 13).unwrap()).unwrap(), audio(13));
    }

    #[test]
    fn a_revoked_token_and_a_missing_track_are_told_apart() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "1",
            &serde_json::json!({}),
            &[track(1), track(404)],
            "format=raw",
        )
        .unwrap();
        assert_eq!(
            load_all(&s, "revoked"),
            vec![(1, Outcome::Unauthorized), (404, Outcome::Unauthorized)]
        );
        let out = load_all(&s, "good");
        assert_eq!(out[0], (1, Outcome::Done));
        assert!(matches!(out[1], (404, Outcome::Failed(_))));
    }

    #[test]
    fn delete_all_leaves_nothing() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[track(1)],
            "format=opus&bitrate=128",
        )
        .unwrap();
        let url: String = s
            .conn
            .query_row("SELECT url FROM downloads", [], |r| r.get(0))
            .unwrap();
        assert_eq!(url, "/api/v1/tracks/1/stream?format=opus&bitrate=128");
        load_all(&s, "good");
        downloads::clear(&s.conn, &s.dir).unwrap();
        assert!(!s.dir.exists());
        assert_eq!(
            state(&s),
            serde_json::json!({ "sets": [], "tracks": {}, "bytes": 0, "auto_bytes": 0 })
        );
    }

    fn part(s: &Setup, id: i64) -> std::path::PathBuf {
        let folder = std::fs::read_dir(&s.dir)
            .ok()
            .and_then(|mut d| d.next())
            .map(|e| e.unwrap().path());
        folder
            .unwrap_or_else(|| s.dir.join("none"))
            .join(format!("{id}.part"))
    }

    /// Leaves a part file as an earlier, cut off try would (the folder made by a first load).
    fn leave_part(s: &Setup, id: i64, bytes: &[u8]) {
        downloads::add_set(
            &s.conn,
            &s.server,
            "track",
            "1",
            &serde_json::json!({}),
            &[track(1)],
            "format=raw",
        )
        .unwrap();
        load_all(s, "good");
        std::fs::write(part(s, id), bytes).unwrap();
    }

    #[test]
    fn a_part_as_long_as_the_file_starts_over_instead_of_blocking_the_queue() {
        let s = setup();
        leave_part(&s, 15, &audio(15));
        downloads::add_set(
            &s.conn,
            &s.server,
            "track",
            "15",
            &serde_json::json!({}),
            &[track(15)],
            "format=raw",
        )
        .unwrap();
        assert_eq!(load_all(&s, "good"), vec![(15, Outcome::Retry)]);
        assert!(!part(&s, 15).exists(), "the part goes");
        assert_eq!(load_all(&s, "good"), vec![(15, Outcome::Done)]);
        assert_eq!(std::fs::read(file_of(&s, 15).unwrap()).unwrap(), audio(15));
    }

    #[test]
    fn a_server_that_ignores_the_range_gives_the_whole_file_again() {
        let s = setup();
        leave_part(&s, 14, &[9u8; 300]);
        downloads::add_set(
            &s.conn,
            &s.server,
            "track",
            "14",
            &serde_json::json!({}),
            &[track(14)],
            "format=raw",
        )
        .unwrap();
        assert_eq!(load_all(&s, "good"), vec![(14, Outcome::Done)]);
        assert_eq!(
            std::fs::read(file_of(&s, 14).unwrap()).unwrap(),
            audio(14),
            "not the old part plus the whole file"
        );
    }

    #[test]
    fn a_failed_track_is_tried_again_when_downloaded_again() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "1",
            &serde_json::json!({}),
            &[track(405)],
            "format=raw",
        )
        .unwrap();
        assert!(matches!(load_all(&s, "good")[0], (405, Outcome::Failed(_))));
        // As the worker marks it.
        s.conn
            .execute(
                "UPDATE downloads SET state = 'failed', error = 'HTTP 404' WHERE track_id = 405",
                [],
            )
            .unwrap();
        assert_eq!(state(&s)["tracks"]["405"], "failed");
        // The set counts it, so the page can say so.
        assert_eq!(state(&s)["sets"][0]["failed"], 1);
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "1",
            &serde_json::json!({}),
            &[track(405)],
            "format=raw",
        )
        .unwrap();
        assert_eq!(load_all(&s, "good"), vec![(405, Outcome::Done)]);
    }

    #[test]
    fn a_track_removed_while_it_loads_leaves_no_file() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "track",
            "1",
            &serde_json::json!({}),
            &[track(1)],
            "format=raw",
        )
        .unwrap();
        let url: String = s
            .conn
            .query_row("SELECT url FROM downloads", [], |r| r.get(0))
            .unwrap();
        // Its set deleted (on the library's connection) while the file was on its way.
        downloads::remove_set(&s.conn, &s.dir, &s.server, "track", "1").unwrap();
        let job = Job {
            server: &s.server,
            token: "good",
            id: 1,
            url: &url,
        };
        assert_eq!(
            downloads::load(&s.client, &s.conn, &s.dir, &job, &mut |_| {}),
            Outcome::Done
        );
        let files: Vec<_> = walkdir::WalkDir::new(&s.dir)
            .into_iter()
            .flatten()
            .filter(|e| e.file_type().is_file())
            .collect();
        assert!(files.is_empty(), "{files:?}");
    }

    /// The worker until `done` says so (at most 10 s), then stopped.
    fn run_worker(
        s: &Setup,
        dl: &downloads::Downloads,
        done: impl Fn(&Setup) -> bool,
    ) -> Vec<String> {
        let unauthorized = std::sync::Mutex::new(vec![]);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                dl.run(
                    |_| {},
                    |server| unauthorized.lock().unwrap().push(server.to_string()),
                )
            });
            let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
            while !done(s) && std::time::Instant::now() < until {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            dl.stop();
        });
        unauthorized.into_inner().unwrap()
    }

    fn worker(s: &Setup) -> downloads::Downloads {
        downloads::Downloads::new(s.dir.clone(), s._tmp.path().join("library.db"))
            .with_pause(std::time::Duration::from_millis(30))
    }

    #[test]
    fn the_worker_loads_with_the_token_and_waits_while_paused() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[track(1), track(2)],
            "format=raw",
        )
        .unwrap();
        // Cut off by the end of the app last time.
        s.conn
            .execute(
                "UPDATE downloads SET state = 'loading' WHERE track_id = 1",
                [],
            )
            .unwrap();
        let dl = worker(&s);
        dl.set_paused(true);
        dl.set_token(&s.server, Some("good".into()));
        let all_done = |s: &Setup| state(s)["sets"][0]["done"] == 2;
        run_worker(&s, &dl, |_| false);
        assert_eq!(
            state(&s)["sets"][0]["done"],
            0,
            "nothing while paused (only Wi-Fi)"
        );
        let dl = worker(&s);
        dl.set_token(&s.server, Some("good".into()));
        run_worker(&s, &dl, all_done);
        assert!(all_done(&s));
    }

    #[test]
    fn the_worker_stops_loading_from_a_server_that_revoked_the_token() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[track(1)],
            "format=raw",
        )
        .unwrap();
        let dl = worker(&s);
        dl.set_token(&s.server, Some("revoked".into()));
        let told = run_worker(&s, &dl, |_| false);
        assert_eq!(
            told,
            vec![s.server.clone()],
            "said once, then no more tries"
        );
        assert_eq!(state(&s)["tracks"]["1"], "queued", "kept for a new login");
    }

    #[test]
    fn the_catalog_lists_what_is_done_in_the_sets_order() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "playlist",
            "3",
            &serde_json::json!({ "name": "Mix" }),
            &[track(2), track(1), track(404)],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        let c = downloads::catalog(&s.conn, &s.dir, &s.server).unwrap();
        assert_eq!(c["sets"][0]["meta"]["name"], "Mix");
        assert_eq!(
            c["sets"][0]["tracks"],
            serde_json::json!([2, 1, 404]),
            "in the playlist's order"
        );
        let ids: Vec<i64> = c["tracks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_i64().unwrap())
            .collect();
        assert_eq!(ids, vec![1, 2], "only what is done (404 failed)");
        let path = std::path::PathBuf::from(c["tracks"][0]["path"].as_str().unwrap());
        assert_eq!(std::fs::read(path).unwrap(), audio(1));
        assert_eq!(c["tracks"][0]["title"], "T1");
    }

    #[test]
    fn a_track_can_bring_its_own_stream() {
        let s = setup();
        let mut aiff = track(5);
        aiff["stream"] = serde_json::json!("format=opus&bitrate=256");
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "1",
            &serde_json::json!({}),
            &[track(4), aiff],
            "format=raw",
        )
        .unwrap();
        let urls: Vec<String> = s
            .conn
            .prepare("SELECT url FROM downloads ORDER BY track_id")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(
            urls,
            vec![
                "/api/v1/tracks/4/stream?format=raw",
                "/api/v1/tracks/5/stream?format=opus&bitrate=256"
            ]
        );
    }

    fn auto_set(s: &Setup, ids: &[i64]) {
        let tracks: Vec<_> = ids.iter().map(|i| track(*i)).collect();
        downloads::add_set(
            &s.conn,
            &s.server,
            downloads::AUTO_KIND,
            downloads::AUTO_REF,
            &serde_json::json!({}),
            &tracks,
            "format=raw",
        )
        .unwrap();
    }

    #[test]
    fn the_automatic_space_does_not_count_what_an_own_download_holds_too() {
        let s = setup();
        auto_set(&s, &[1, 2]);
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[track(2)],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        let st = state(&s);
        assert_eq!(st["bytes"], 2000);
        assert_eq!(st["auto_bytes"], 1000, "track 2 is the album's as well");
        let auto = downloads::auto_state(&s.conn, &s.server).unwrap();
        let owned: Vec<(i64, bool)> = auto["tracks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| (t["id"].as_i64().unwrap(), t["owned"].as_bool().unwrap()))
            .collect();
        assert_eq!(owned, vec![(1, false), (2, true)]);
        assert_eq!(auto["known"], serde_json::json!([1, 2]));
        assert_eq!(auto["tracks"][0]["state"], "done");
        assert_eq!(auto["tracks"][0]["bytes"], 1000);
        assert_eq!(auto["tracks"][0]["track"]["title"], "T1");
    }

    #[test]
    fn an_exchange_keeps_own_downloads_and_forgets_what_it_lets_go() {
        let s = setup();
        auto_set(&s, &[1, 2, 3]);
        downloads::add_set(
            &s.conn,
            &s.server,
            "playlist",
            "3",
            &serde_json::json!({}),
            &[track(3)],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        downloads::mark_heard(&s.conn, &s.server, 1).unwrap();
        downloads::mark_heard(&s.conn, &s.server, 3).unwrap();
        // Not in the set: not noted.
        downloads::mark_heard(&s.conn, &s.server, 99).unwrap();
        let heard = |s: &Setup| -> Vec<i64> {
            let auto = downloads::auto_state(&s.conn, &s.server).unwrap();
            auto["tracks"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|t| t["heard"].as_bool().unwrap())
                .map(|t| t["id"].as_i64().unwrap())
                .collect()
        };
        assert_eq!(heard(&s), vec![1, 3]);
        let noted: i64 = s
            .conn
            .query_row("SELECT count(*) FROM auto_heard", [], |r| r.get(0))
            .unwrap();
        assert_eq!(noted, 2);
        let file_1 = file_of(&s, 1).unwrap();
        let file_3 = file_of(&s, 3).unwrap();
        // The exchange: the set without the heard tracks.
        auto_set(&s, &[2]);
        downloads::prune(&s.conn, &s.dir).unwrap();
        assert!(!file_1.exists(), "a heard track goes");
        assert!(file_3.exists(), "the playlist still holds track 3");
        let left: Vec<i64> = s
            .conn
            .prepare("SELECT track_id FROM auto_heard")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(left, vec![3], "only what is still downloaded is remembered");
        // Emptying the automatic downloads leaves the playlist's track.
        downloads::remove_set(
            &s.conn,
            &s.dir,
            &s.server,
            downloads::AUTO_KIND,
            downloads::AUTO_REF,
        )
        .unwrap();
        assert_eq!(state(&s)["tracks"], serde_json::json!({ "3": "done" }));
        downloads::clear(&s.conn, &s.dir).unwrap();
        let noted: i64 = s
            .conn
            .query_row("SELECT count(*) FROM auto_heard", [], |r| r.get(0))
            .unwrap();
        assert_eq!(noted, 0);
    }
    #[test]
    fn a_revoked_server_leaves_nothing_of_its_downloads() {
        let s = setup();
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[track(1)],
            "format=raw",
        )
        .unwrap();
        downloads::add_set(
            &s.conn,
            "http://other",
            "album",
            "1",
            &serde_json::json!({}),
            &[track(1)],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        downloads::forget_server(&s.conn, &s.dir, &s.server).unwrap();
        assert_eq!(
            state(&s),
            serde_json::json!({ "sets": [], "tracks": {}, "bytes": 0, "auto_bytes": 0 })
        );
        let other: i64 = s
            .conn
            .query_row(
                "SELECT count(*) FROM download_sets WHERE server = 'http://other'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(other, 1, "another server's downloads stay");
    }

    #[test]
    fn covers_come_once_into_the_servers_folder_and_only_by_hash() {
        let s = setup();
        assert!(downloads::load_cover(
            &s.client, &s.dir, &s.server, "good", "abc123"
        ));
        assert!(
            downloads::load_cover(&s.client, &s.dir, &s.server, "good", "abc123"),
            "there already"
        );
        assert!(!downloads::load_cover(
            &s.client,
            &s.dir,
            &s.server,
            "good",
            "../../evil"
        ));
        assert!(!downloads::load_cover(
            &s.client, &s.dir, &s.server, "revoked", "def456"
        ));
        let c = downloads::catalog(&s.conn, &s.dir, &s.server).unwrap();
        assert_eq!(c["covers"], serde_json::json!(["abc123"]));
        let file = std::path::PathBuf::from(c["covers_dir"].as_str().unwrap()).join("abc123.jpg");
        assert!(file.exists());
    }

    #[test]
    fn an_artists_picture_comes_once_and_the_catalog_tells_whose_it_is() {
        let s = setup();
        assert!(downloads::load_artist_cover(
            &s.client, &s.dir, &s.server, "good", 7
        ));
        assert!(downloads::load_artist_cover(
            &s.client, &s.dir, &s.server, "good", 8
        ));
        assert!(
            !downloads::load_artist_cover(&s.client, &s.dir, &s.server, "good", 9),
            "unknown artist"
        );
        assert!(!downloads::load_artist_cover(
            &s.client, &s.dir, &s.server, "revoked", 7
        ));
        let c = downloads::catalog(&s.conn, &s.dir, &s.server).unwrap();
        assert_eq!(
            c["artist_covers"],
            serde_json::json!({ "7": "ab12", "8": "" })
        );
        assert_eq!(c["covers"], serde_json::json!(["ab12"]));
    }

    #[test]
    fn artists_missing_a_picture_are_found_once_and_not_those_that_failed() {
        let s = setup();
        let mut a = track(1);
        a["artist_id"] = serde_json::json!(7);
        let mut b = track(2);
        b["artist_id"] = serde_json::json!(8);
        let mut c = track(3);
        c["artist_id"] = serde_json::json!(7);
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[a, b, c],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        let servers = vec![s.server.clone()];
        let none = std::collections::HashSet::new();
        let mut found = downloads::missing_artist_covers(&s.conn, &s.dir, &servers, &none);
        found.sort();
        assert_eq!(found, vec![(s.server.clone(), 7), (s.server.clone(), 8)]);
        let failed = std::collections::HashSet::from([(s.server.clone(), 7)]);
        assert_eq!(
            downloads::missing_artist_covers(&s.conn, &s.dir, &servers, &failed),
            vec![(s.server.clone(), 8)]
        );
        assert!(downloads::load_artist_cover(
            &s.client, &s.dir, &s.server, "good", 8
        ));
        assert_eq!(
            downloads::missing_artist_covers(&s.conn, &s.dir, &servers, &failed),
            vec![]
        );
        assert_eq!(
            downloads::missing_artist_covers(&s.conn, &s.dir, &[], &none),
            vec![]
        );
    }

    #[test]
    fn covers_missing_are_found_once_per_hash_and_not_those_that_failed() {
        let s = setup();
        let mut a = track(1);
        a["cover"] = serde_json::json!("aa11");
        let mut b = track(2);
        b["cover"] = serde_json::json!("bb22");
        downloads::add_set(
            &s.conn,
            &s.server,
            "album",
            "7",
            &serde_json::json!({}),
            &[a, b],
            "format=raw",
        )
        .unwrap();
        load_all(&s, "good");
        let servers = vec![s.server.clone()];
        let none = std::collections::HashSet::new();
        let mut found = downloads::missing_covers(&s.conn, &s.dir, &servers, &none);
        found.sort();
        assert_eq!(
            found,
            vec![
                (s.server.clone(), "aa11".to_string()),
                (s.server.clone(), "bb22".to_string())
            ]
        );
        let failed: std::collections::HashSet<String> = ["aa11".to_string()].into();
        assert_eq!(
            downloads::missing_covers(&s.conn, &s.dir, &servers, &failed),
            vec![(s.server.clone(), "bb22".to_string())]
        );
        assert!(downloads::load_cover(
            &s.client, &s.dir, &s.server, "good", "bb22"
        ));
        assert_eq!(
            downloads::missing_covers(&s.conn, &s.dir, &servers, &failed),
            vec![]
        );
        // A server without a token now: not this run's.
        assert_eq!(
            downloads::missing_covers(&s.conn, &s.dir, &[], &none),
            vec![]
        );
    }
}

// --- covers set by hand (usercover.rs) ---------------------------------------------------------

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn picture(color: [u8; 3]) -> serde_json::Value {
    serde_json::json!({ "image": base64(&png(color)) })
}

fn set_cover(
    l: &Lib,
    method: &str,
    path: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, super::api::ApiError> {
    super::usercover::request(&l.conn, &l.covers, method, path, &body).expect("a cover request")
}

fn album_id(l: &Lib, title: &str) -> i64 {
    get(&l.conn, "/albums", serde_json::json!({}))["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["title"] == title)
        .unwrap()["id"]
        .as_i64()
        .unwrap()
}

#[test]
fn base64_pictures_are_read_with_and_without_padding_and_nothing_else() {
    use super::usercover::decode_for_test as decode;
    for len in 0..8usize {
        let data: Vec<u8> = (0..len as u8).map(|i| i.wrapping_mul(37)).collect();
        let text = base64(&data);
        assert_eq!(decode(&text), Some(data.clone()), "{text}");
        assert_eq!(decode(text.trim_end_matches('=')), Some(data));
    }
    assert_eq!(decode("ab$d"), None);
}

#[test]
fn an_own_album_cover_wins_everywhere_and_removing_it_brings_back_the_old_one() {
    let l = sample();
    let erstes = album_id(&l, "Erstes");
    let zweites = album_id(&l, "Zweites");
    let scanned = get(&l.conn, &format!("/albums/{erstes}"), serde_json::json!({}));
    let old = scanned["cover"].as_str().unwrap().to_string();
    assert_eq!(scanned["custom_cover"], false);
    // Without a cover at all: the placeholder, and nothing to remove.
    assert!(get(
        &l.conn,
        &format!("/albums/{zweites}"),
        serde_json::json!({})
    )["cover"]
        .is_null());

    let music_before = snapshot(&l.music);
    let set = set_cover(
        &l,
        "POST",
        &format!("/albums/{erstes}/cover"),
        picture([200, 10, 10]),
    )
    .unwrap();
    assert_eq!(set["custom_cover"], true);
    let new = set["cover"].as_str().unwrap().to_string();
    assert_ne!(new, old);
    // Small like the scanned ones: 64, 256 and 600 px.
    for size in [64, 256, 600] {
        assert!(l.covers.path(&new, size).exists(), "{size}");
    }

    let detail = get(&l.conn, &format!("/albums/{erstes}"), serde_json::json!({}));
    assert_eq!(detail["cover"], new.as_str());
    assert_eq!(detail["custom_cover"], true);
    // Its tracks (also the one with a cover of its own), the album list and its artist.
    for t in detail["tracks"].as_array().unwrap() {
        assert_eq!(t["cover"], new.as_str());
    }
    let list = get(&l.conn, "/albums", serde_json::json!({}));
    let item = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["id"] == erstes)
        .unwrap();
    assert_eq!(item["cover"], new.as_str());
    let artists = get(&l.conn, "/artists", serde_json::json!({}));
    let anna = artists["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["name"] == "Anna")
        .unwrap();
    assert_eq!(anna["cover"], new.as_str());
    // The other album is not touched.
    assert!(get(
        &l.conn,
        &format!("/albums/{zweites}"),
        serde_json::json!({})
    )["cover"]
        .is_null());

    // Another picture replaces it; removing goes back to the cover of the files.
    let other = set_cover(
        &l,
        "POST",
        &format!("/albums/{erstes}/cover"),
        picture([10, 200, 10]),
    )
    .unwrap();
    assert_ne!(other["cover"], new.as_str());
    let removed = set_cover(
        &l,
        "DELETE",
        &format!("/albums/{erstes}/cover"),
        serde_json::Value::Null,
    )
    .unwrap();
    assert_eq!(
        removed,
        serde_json::json!({ "cover": old, "custom_cover": false })
    );
    let gone = set_cover(
        &l,
        "DELETE",
        &format!("/albums/{zweites}/cover"),
        serde_json::Value::Null,
    )
    .unwrap();
    assert_eq!(
        gone,
        serde_json::json!({ "cover": null, "custom_cover": false })
    );

    assert_eq!(
        snapshot(&l.music),
        music_before,
        "the music is never written to"
    );
}

#[test]
fn an_own_cover_survives_every_rescan_a_moved_file_and_a_new_scanned_cover() {
    let l = sample();
    let erstes = album_id(&l, "Erstes");
    let new = set_cover(
        &l,
        "POST",
        &format!("/albums/{erstes}/cover"),
        picture([9, 9, 200]),
    )
    .unwrap()["cover"]
        .as_str()
        .unwrap()
        .to_string();
    let cover =
        || get(&l.conn, &format!("/albums/{erstes}"), serde_json::json!({}))["cover"].clone();

    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(cover(), new.as_str());

    // Moved and renamed, and the file with the scanned cover replaced by one with another cover.
    std::fs::create_dir_all(l.music.join("Sorted")).unwrap();
    std::fs::rename(l.music.join("A/2.wav"), l.music.join("Sorted/zwei.wav")).unwrap();
    song(
        &l.music.join("A/1.wav"),
        Song {
            title: "Morgen",
            artist: "Anna",
            album_artist: None,
            album: "Erstes",
            track: 1,
            year: Some(1999),
            cover: Some(png([77, 77, 77])),
        },
    );
    scan::scan_all(&l.conn, &l.covers, |_| {}).unwrap();
    assert_eq!(cover(), new.as_str());
    assert_eq!(album_id(&l, "Erstes"), erstes);

    // Taking it away shows what the scan found meanwhile.
    let removed = set_cover(
        &l,
        "DELETE",
        &format!("/albums/{erstes}/cover"),
        serde_json::Value::Null,
    )
    .unwrap();
    assert!(removed["cover"].is_string());
    assert_ne!(removed["cover"], new.as_str());
}

#[test]
fn a_playlist_gets_an_own_picture_or_a_design_and_goes_back_to_its_first_track() {
    let l = sample();
    let ids = track_ids(&l.conn); // Abend, Beat, Morgen
    let morgen = ids[2];
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "Mix", "track_ids": [morgen] }),
    );
    let pid = p["id"].as_i64().unwrap();
    let first = p["cover"].as_str().unwrap().to_string(); // the first track's
    assert_eq!(
        (p["cover_source"].as_str(), p["cover_preset"].is_null()),
        (Some("auto"), true)
    );

    let up = set_cover(
        &l,
        "POST",
        &format!("/playlists/{pid}/cover"),
        picture([50, 60, 70]),
    )
    .unwrap();
    assert_eq!(up["cover_source"], "upload");
    assert_ne!(up["cover"], first.as_str());
    assert!(up["cover_preset"].is_null());
    assert_eq!(up["version"], p["version"].as_i64().unwrap() + 1);
    let own = up["cover"].as_str().unwrap().to_string();
    // The list, one playlist and the recently played show it.
    assert_eq!(
        get(&l.conn, &format!("/playlists/{pid}"), serde_json::json!({}))["cover"],
        own.as_str()
    );
    assert_eq!(
        get(&l.conn, "/playlists", serde_json::json!({}))[0]["cover"],
        own.as_str()
    );
    call(
        &l.conn,
        "POST",
        "/history",
        serde_json::json!({ "track_id": morgen, "listened_ms": 1, "context": format!("playlist:{pid}") }),
    );
    assert_eq!(
        get(&l.conn, "/history/recent", serde_json::json!({}))[0]["cover"],
        own.as_str()
    );

    // A built-in design takes the place of the picture.
    let design = set_cover(
        &l,
        "PUT",
        &format!("/playlists/{pid}/cover"),
        serde_json::json!({ "preset": 7 }),
    )
    .unwrap();
    assert_eq!(
        (
            design["cover_source"].as_str(),
            design["cover_preset"].as_i64()
        ),
        (Some("preset"), Some(7))
    );
    assert_eq!(design["cover"], first.as_str());
    assert_eq!(
        get(&l.conn, "/history/recent", serde_json::json!({}))[0]["cover_preset"],
        7
    );

    // Back: no picture, no design.
    let back = set_cover(
        &l,
        "PUT",
        &format!("/playlists/{pid}/cover"),
        serde_json::json!({ "preset": null }),
    )
    .unwrap();
    assert_eq!(back["cover_source"], "auto");
    assert!(back["cover_preset"].is_null());
    assert_eq!(back["cover"], first.as_str());

    // An album cover by hand shows in a playlist that has none of its own.
    let erstes = album_id(&l, "Erstes");
    let album = set_cover(
        &l,
        "POST",
        &format!("/albums/{erstes}/cover"),
        picture([1, 1, 1]),
    )
    .unwrap();
    assert_eq!(
        get(&l.conn, &format!("/playlists/{pid}"), serde_json::json!({}))["cover"],
        album["cover"]
    );
}

#[test]
fn a_picture_that_is_too_big_or_broken_is_refused_and_changes_nothing() {
    let l = sample();
    let erstes = album_id(&l, "Erstes");
    let before = get(&l.conn, &format!("/albums/{erstes}"), serde_json::json!({}));
    let path = format!("/albums/{erstes}/cover");
    let refused = |body: serde_json::Value| {
        let e = set_cover(&l, "POST", &path, body).unwrap_err();
        (e.status, e.code)
    };
    // Not a picture: text, nothing, characters outside base64, bytes that are no image.
    assert_eq!(
        refused(serde_json::json!({ "image": base64(b"just some text, not a picture") })),
        (422, "bad_image")
    );
    assert_eq!(
        refused(serde_json::json!({ "image": "" })),
        (422, "bad_image")
    );
    assert_eq!(refused(serde_json::json!({})), (422, "bad_image"));
    assert_eq!(
        refused(serde_json::json!({ "image": "%%%" })),
        (422, "bad_image")
    );
    // Cut off in the middle: the header is there, the picture is not.
    let cut = png([1, 2, 3]);
    assert_eq!(
        refused(serde_json::json!({ "image": base64(&cut[..cut.len() / 2]) })),
        (422, "bad_image")
    );
    // Too many bytes, however small it is as a picture.
    let big = vec![0u8; super::usercover::MAX_BYTES + 100];
    assert_eq!(
        refused(serde_json::json!({ "image": base64(&big) })),
        (413, "too_large")
    );
    // Too many pixels for a few bytes: a picture that would need hundreds of MB to open.
    let wide = image::GrayImage::from_pixel(8000, 8000, image::Luma([5]));
    let mut bytes = std::io::Cursor::new(Vec::new());
    wide.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
    assert_eq!(
        refused(serde_json::json!({ "image": base64(bytes.get_ref()) })),
        (413, "too_large")
    );

    assert_eq!(
        get(&l.conn, &format!("/albums/{erstes}"), serde_json::json!({})),
        before
    );
    // For playlists, designs and ids the same care.
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "Leer" }),
    );
    let pid = p["id"].as_i64().unwrap();
    for body in [
        serde_json::json!({ "preset": 0 }),
        serde_json::json!({ "preset": 26 }),
        serde_json::json!({ "preset": "x" }),
    ] {
        assert_eq!(
            set_cover(&l, "PUT", &format!("/playlists/{pid}/cover"), body)
                .unwrap_err()
                .status,
            422
        );
    }
    assert_eq!(
        set_cover(
            &l,
            "POST",
            &format!("/playlists/{pid}/cover"),
            serde_json::json!({ "image": "!" })
        )
        .unwrap_err()
        .code,
        "bad_image"
    );
    assert_eq!(
        get(&l.conn, &format!("/playlists/{pid}"), serde_json::json!({}))["version"],
        p["version"]
    );
    for (m, path) in [
        ("POST", "/albums/999/cover"),
        ("DELETE", "/albums/999/cover"),
        ("POST", "/playlists/999/cover"),
        ("PUT", "/playlists/999/cover"),
        ("POST", "/albums/x/cover"),
    ] {
        assert_eq!(
            set_cover(&l, m, path, picture([1, 2, 3]))
                .unwrap_err()
                .status,
            404,
            "{path}"
        );
    }
    // Other requests are not its business.
    assert!(super::usercover::request(
        &l.conn,
        &l.covers,
        "GET",
        "/albums",
        &serde_json::Value::Null
    )
    .is_none());
    assert!(super::usercover::request(
        &l.conn,
        &l.covers,
        "GET",
        "/albums/1/cover",
        &serde_json::Value::Null
    )
    .is_none());
}

// --- the extract for the Android widgets (widgets.rs) ---------------------------------------

#[test]
fn the_widgets_get_playlists_with_their_files_and_the_albums_that_have_a_cover() {
    let l = sample();
    let t = track_ids(&l.conn); // Abend, Beat, Morgen
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "Mein Mix", "track_ids": [t[2], t[1]] }),
    );
    let id = p["id"].as_i64().unwrap();
    let extract = super::widgets::build(&l.conn, &l.cover_dir).unwrap();

    assert_eq!(extract["ready"], true);
    assert_eq!(extract["tracks"], 3);
    assert_eq!(extract["covers"], l.cover_dir.to_string_lossy().as_ref());
    let playlists = extract["playlists"].as_array().unwrap();
    assert_eq!(playlists.len(), 1);
    assert_eq!(playlists[0]["id"], id);
    assert_eq!(playlists[0]["name"], "Mein Mix");
    // Its tracks in the playlist's order, each with the file to play and what the notification shows.
    let titles: Vec<&str> = playlists[0]["tracks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles, ["Morgen", "Beat"]);
    let first = &playlists[0]["tracks"][0];
    assert!(first["path"].as_str().unwrap().ends_with("1.wav"));
    assert_eq!(
        (first["artist"].as_str(), first["album"].as_str()),
        (Some("Anna"), Some("Erstes"))
    );
    assert!(first["ms"].as_i64().unwrap() > 0);
    // No picture of its own: the first track's, as in the pages.
    assert_eq!(playlists[0]["cover"], first["cover"]);
    assert!(playlists[0]["cover"].is_string());
    assert!(playlists[0]["preset"].is_null());
    // Only "Erstes" has a cover.
    let albums = extract["albums"].as_array().unwrap();
    assert_eq!(albums.len(), 1);
    assert_eq!(
        (albums[0]["title"].as_str(), albums[0]["artist"].as_str()),
        (Some("Erstes"), Some("Anna"))
    );
    assert!(albums[0]["cover"].is_string());
}

#[test]
fn a_playlists_own_design_goes_with_it_and_a_hand_set_album_cover_counts() {
    let l = sample();
    let p = call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "Leer" }),
    );
    let id = p["id"].as_i64().unwrap();
    set_cover(
        &l,
        "PUT",
        &format!("/playlists/{id}/cover"),
        serde_json::json!({ "preset": 7 }),
    )
    .unwrap();
    let zweites = album_id(&l, "Zweites");
    l.conn
        .execute(
            "UPDATE albums SET custom_cover = 'abc' WHERE id = ?1",
            [zweites],
        )
        .unwrap();
    let extract = super::widgets::build(&l.conn, &l.cover_dir).unwrap();
    assert_eq!(extract["playlists"][0]["preset"], 7);
    assert_eq!(
        extract["playlists"][0]["tracks"].as_array().unwrap().len(),
        0
    );
    let covers: Vec<(&str, &str)> = extract["albums"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| (a["title"].as_str().unwrap(), a["cover"].as_str().unwrap()))
        .collect();
    assert!(covers.contains(&("Zweites", "abc")), "{covers:?}");
}

#[test]
fn a_library_without_a_music_folder_is_not_ready() {
    let dir = tempfile::tempdir().unwrap();
    let conn = db::open(&dir.path().join("library.db")).unwrap();
    let extract = super::widgets::build(&conn, &dir.path().join("covers")).unwrap();
    assert_eq!(extract["ready"], false);
    assert_eq!(extract["tracks"], 0);
    assert_eq!(extract["playlists"], serde_json::json!([]));
    assert_eq!(extract["albums"], serde_json::json!([]));
}

#[test]
fn the_extract_is_written_whole_or_not_at_all_and_replaced_by_the_next() {
    let l = sample();
    let file = l._dir.path().join(super::widgets::FILE);
    super::widgets::export(&l.conn, &l.cover_dir, &file).unwrap();
    let read = |f: &Path| -> serde_json::Value {
        serde_json::from_slice(&std::fs::read(f).unwrap()).unwrap()
    };
    assert_eq!(read(&file)["playlists"].as_array().unwrap().len(), 0);
    call(
        &l.conn,
        "POST",
        "/playlists",
        serde_json::json!({ "name": "Neu" }),
    );
    super::widgets::export(&l.conn, &l.cover_dir, &file).unwrap();
    assert_eq!(read(&file)["playlists"][0]["name"], "Neu");
    // Nothing of the half-written copy stays.
    assert!(!file.with_extension("json.part").exists());
    // A folder that cannot be written: an error to log, the old file stays.
    let gone = l._dir.path().join("nowhere").join(super::widgets::FILE);
    assert!(super::widgets::export(&l.conn, &l.cover_dir, &gone).is_err());
    assert_eq!(read(&file)["playlists"][0]["name"], "Neu");
}

#[test]
fn only_changes_to_playlists_and_covers_bring_the_extract_up_to_date() {
    use super::widgets::affects;
    assert!(affects("POST", "/playlists"));
    assert!(affects("PATCH", "/playlists/3"));
    assert!(affects("DELETE", "/playlists/3"));
    assert!(affects("POST", "/playlists/3/items"));
    assert!(affects("POST", "/albums/5/cover"));
    assert!(affects("DELETE", "/albums/5/cover"));
    assert!(!affects("GET", "/playlists"));
    assert!(!affects("POST", "/favorites"));
    assert!(!affects("POST", "/history"));
}
