//! Music on this device, without a server (ticket "Apps: lokale Musik abspielen"): the folders
//! the user chose, scanned into a small database of the app (db.rs, scan.rs) with their covers
//! (cover.rs). The frontend reaches it through the commands below; from step 3 on it answers the
//! pages' requests in the REST API's shapes (frontend/src/lib/source.ts).

pub mod api;
mod cover;
mod db;
pub mod downloads;
mod own;
mod scan;
#[cfg(test)]
mod tests;
mod usercover;
pub mod widgets;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use rusqlite::Connection;
use tauri::{AppHandle, Emitter, Manager};

pub struct Library {
    /// For the queries; a scan writes on a connection of its own.
    conn: Mutex<Connection>,
    db: PathBuf,
    covers: cover::Covers,
    scanning: AtomicBool,
}

impl Library {
    pub fn open(app: &AppHandle) -> Result<Self, String> {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("local");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let db = dir.join("library.db");
        let conn = db::open(&db).map_err(|e| e.to_string())?;
        let lib = Self {
            conn: Mutex::new(conn),
            db,
            covers: cover::Covers::new(dir.join("covers")),
            scanning: AtomicBool::new(false),
        };
        lib.allow_files(app);
        // The home screen widgets read an extract of it (widgets.rs), also after a fresh start.
        if let Ok(conn) = lib.conn.lock() {
            lib.export_widgets(&conn);
        }
        Ok(lib)
    }

    /// Keeps the extract for the Android widgets up to date (widgets.rs). A failure is only logged:
    /// the widgets then show what they had.
    fn export_widgets(&self, conn: &Connection) {
        let Some(dir) = self.db.parent() else {
            return;
        };
        if let Err(e) = widgets::export(conn, self.covers.dir(), &dir.join(widgets::FILE)) {
            eprintln!("widget extract not written: {e}");
        }
    }

    /// The pages load covers and the player streams files through the asset protocol: only from
    /// the music folders and the covers, nothing else of the device.
    fn allow_files(&self, app: &AppHandle) {
        let scope = app.asset_protocol_scope();
        let _ = scope.allow_directory(self.covers.dir(), false);
        // Downloads from a server, played from their files offline (downloads.rs).
        if let Some(dir) = self.db.parent() {
            let _ = scope.allow_directory(dir.join("downloads"), true);
        }
        if let Ok(conn) = self.conn.lock() {
            if let Ok(mut stmt) = conn.prepare("SELECT path FROM roots") {
                if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                    for path in rows.flatten() {
                        let _ = scope.allow_directory(path, true);
                    }
                }
            }
        }
    }
}

#[derive(serde::Serialize)]
pub struct Root {
    pub id: i64,
    pub path: String,
    /// The folder is there now. A memory card taken out or a share not mounted is not: its tracks
    /// stay in the library meanwhile (the scan skips it), and the page says why they do not play.
    pub reachable: bool,
}

#[derive(serde::Serialize)]
pub struct Status {
    tracks: i64,
    scanning: bool,
    /// Where the covers are (`<hash>_<size>.jpg`), for their asset URLs.
    covers: String,
}

fn err(e: impl ToString) -> String {
    e.to_string()
}

/// The music folders.
#[tauri::command]
pub fn local_roots(lib: tauri::State<'_, Library>) -> Result<Vec<Root>, String> {
    list_roots(&lib.conn.lock().unwrap())
}

pub(crate) fn list_roots(conn: &rusqlite::Connection) -> Result<Vec<Root>, String> {
    let mut stmt = conn
        .prepare("SELECT id, path FROM roots ORDER BY path")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            let path: String = r.get(1)?;
            Ok(Root {
                id: r.get(0)?,
                reachable: std::path::Path::new(&path).is_dir(),
                path,
            })
        })
        .map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

/// Adds a music folder (it is scanned with the next `local_scan`).
// The commands that write are async: Tauri runs them off the main thread, so waiting for a scan's
// batch does not freeze the window.
#[tauri::command]
pub async fn local_add_root(
    app: AppHandle,
    lib: tauri::State<'_, Library>,
    path: String,
) -> Result<i64, String> {
    let path = PathBuf::from(path);
    if !path.is_dir() {
        return Err("not a folder".into());
    }
    let id = {
        let conn = lib.conn.lock().unwrap();
        let downloads = lib.db.parent().map(|dir| dir.join("downloads"));
        scan::add_root_apart_from(&conn, &path, downloads.as_deref()).map_err(|e| match e {
            scan::AddError::Overlaps(other) => format!("overlaps:{other}"),
            scan::AddError::Downloads(dir) => format!("downloads:{dir}"),
            scan::AddError::Db(e) => e,
        })?
    };
    // As stored (canonical): the tracks' paths start with it.
    let _ = app
        .asset_protocol_scope()
        .allow_directory(scan::canonical(&path), true);
    Ok(id)
}

/// Not while a scan runs (it would store tracks of the folder that is gone): try again after it.
#[tauri::command]
pub async fn local_remove_root(lib: tauri::State<'_, Library>, id: i64) -> Result<(), String> {
    if lib.scanning.load(Ordering::SeqCst) {
        return Err("scanning".into());
    }
    // Its files stay readable through the asset protocol until the app starts again (then only
    // the folders left are allowed): a scope cannot take back an allowed folder, only forbid it for
    // good, and the same folder added again would then not play.
    let conn = lib.conn.lock().unwrap();
    scan::remove_root(&conn, id).map_err(err)?;
    lib.export_widgets(&conn);
    Ok(())
}

#[tauri::command]
pub fn local_status(lib: tauri::State<'_, Library>) -> Result<Status, String> {
    let tracks = scan::count(&lib.conn.lock().unwrap()).map_err(err)?;
    Ok(Status {
        tracks,
        scanning: lib.scanning.load(Ordering::SeqCst),
        covers: lib.covers.dir().to_string_lossy().into(),
    })
}

/// A music folder chosen by the user: the system's folder dialog on the desktop. On Android the
/// frontend asks the audium plugin for its folder dialog instead (localSource.ts `pickFolder`,
/// FolderPath.kt); here a phone gets None. None also when the user cancelled.
#[tauri::command]
pub async fn local_pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        let mut dialog = rfd::AsyncFileDialog::new();
        // In front of the app's window, as its child.
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        Ok(dialog
            .pick_folder()
            .await
            .map(|f| f.path().to_string_lossy().to_string()))
    }
    #[cfg(mobile)]
    {
        let _ = app;
        Ok(None)
    }
}

/// The library's answer to one request of the REST API's shape (api.rs), or the API's error.
#[tauri::command]
pub async fn local_request(
    lib: tauri::State<'_, Library>,
    method: String,
    path: String,
    params: Option<serde_json::Map<String, serde_json::Value>>,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, api::ApiError> {
    let conn = lib.conn.lock().unwrap();
    let body = body.unwrap_or_default();
    // Setting or removing a cover by hand needs the folder of the covers (usercover.rs).
    if let Some(answer) = usercover::request(&conn, &lib.covers, &method, &path, &body) {
        if answer.is_ok() {
            lib.export_widgets(&conn);
        }
        return answer;
    }
    let answer = api::handle(&conn, &method, &path, &params.unwrap_or_default(), &body);
    if answer.is_ok() && widgets::affects(&method, &path) {
        lib.export_widgets(&conn);
    }
    answer
}

/// Scans in the background (only what changed); the event "local-scan" says how far it is
/// ({files}) and how it ended ({done, summary} or {done, error}). One scan at a time.
#[tauri::command]
pub fn local_scan(app: AppHandle) -> Result<(), String> {
    // Not there if the database could not be opened at the start: an error, not a crash.
    let lib = app
        .try_state::<Library>()
        .ok_or("local library not available")?;
    if lib.scanning.swap(true, Ordering::SeqCst) {
        return Ok(());
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(lib) = app.try_state::<Library>() else {
            return;
        };
        let result = db::open(&lib.db).and_then(|conn| {
            let summary = scan::scan_all(&conn, &lib.covers, |files| {
                let _ = app.emit("local-scan", serde_json::json!({ "files": files }));
            })?;
            // Before the page hears of it: the widgets then see what the scan found.
            lib.export_widgets(&conn);
            Ok(summary)
        });
        lib.scanning.store(false, Ordering::SeqCst);
        let _ = match result {
            Ok(summary) => app.emit(
                "local-scan",
                serde_json::json!({ "done": true, "summary": summary }),
            ),
            Err(e) => app.emit(
                "local-scan",
                serde_json::json!({ "done": true, "error": e.to_string() }),
            ),
        };
    });
    Ok(())
}

// --- downloads from a server, to play offline (downloads.rs) -----------------------------------

impl Library {
    /// The downloads' state: their folder next to the library's database.
    pub fn downloads(&self) -> downloads::Downloads {
        let dir = self.db.parent().map(PathBuf::from).unwrap_or_default();
        downloads::Downloads::new(dir.join("downloads"), self.db.clone())
    }
}

/// Starts the worker that loads the files (one at a time, as long as the app runs). Reports go
/// to the pages as the event "download", a revoked token as "download-unauthorized".
pub fn start_downloads(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(dl) = app.try_state::<downloads::Downloads>() else {
            return;
        };
        dl.run(
            |p| {
                let _ = app.emit("download", p);
            },
            |server| {
                let _ = app.emit("download-unauthorized", server);
            },
        );
    });
}

fn dl_state<'a>(
    app: &'a AppHandle,
) -> Result<
    (
        tauri::State<'a, Library>,
        tauri::State<'a, downloads::Downloads>,
    ),
    String,
> {
    Ok((
        app.try_state::<Library>()
            .ok_or("local library not available")?,
        app.try_state::<downloads::Downloads>()
            .ok_or("downloads not available")?,
    ))
}

/// The app's token for a server (None: logged out), so the worker may load from it.
#[tauri::command]
pub fn download_auth(app: AppHandle, server: String, token: Option<String>) -> Result<(), String> {
    dl_state(&app)?.1.set_token(&server, token);
    Ok(())
}

/// "Only over Wi-Fi" while on a mobile network: waits until it is on Wi-Fi again.
#[tauri::command]
pub fn download_pause(app: AppHandle, paused: bool) -> Result<(), String> {
    dl_state(&app)?.1.set_paused(paused);
    Ok(())
}

/// Downloads a set (a track, an album, a playlist, a mix, the favorite songs) as it is now: new
/// tracks are queued, tracks it lost meanwhile go unless another set holds them.
#[tauri::command]
pub fn download_add(
    app: AppHandle,
    server: String,
    kind: String,
    reference: String,
    meta: serde_json::Value,
    tracks: Vec<serde_json::Value>,
    stream: String,
) -> Result<(), String> {
    let (lib, dl) = dl_state(&app)?;
    {
        let conn = lib.conn.lock().unwrap();
        downloads::add_set(&conn, &server, &kind, &reference, &meta, &tracks, &stream)?;
        downloads::prune(&conn, dl.dir())?;
    }
    dl.wake();
    Ok(())
}

#[tauri::command]
pub fn download_remove(
    app: AppHandle,
    server: String,
    kind: String,
    reference: String,
) -> Result<(), String> {
    let (lib, dl) = dl_state(&app)?;
    let conn = lib.conn.lock().unwrap();
    downloads::remove_set(&conn, dl.dir(), &server, &kind, &reference)
}

#[tauri::command]
pub fn download_state(app: AppHandle, server: String) -> Result<serde_json::Value, String> {
    let (lib, _) = dl_state(&app)?;
    let conn = lib.conn.lock().unwrap();
    downloads::state(&conn, &server)
}

/// Settings > Downloads > "Delete all downloads": of every server.
#[tauri::command]
pub fn download_clear(app: AppHandle) -> Result<(), String> {
    let (lib, dl) = dl_state(&app)?;
    let conn = lib.conn.lock().unwrap();
    downloads::clear(&conn, dl.dir())
}

/// A track of the automatic downloads was played (downloads::mark_heard).
#[tauri::command]
pub fn download_heard(app: AppHandle, server: String, track_id: i64) -> Result<(), String> {
    let (lib, _) = dl_state(&app)?;
    let conn = lib.conn.lock().unwrap();
    downloads::mark_heard(&conn, &server, track_id)
}

/// What the exchange of the automatic downloads needs (downloads::auto_state).
#[tauri::command]
pub fn download_auto_state(app: AppHandle, server: String) -> Result<serde_json::Value, String> {
    let (lib, _) = dl_state(&app)?;
    let conn = lib.conn.lock().unwrap();
    downloads::auto_state(&conn, &server)
}

/// The downloads of a server to use offline (downloads::catalog).
#[tauri::command]
pub fn download_catalog(app: AppHandle, server: String) -> Result<serde_json::Value, String> {
    let (lib, dl) = dl_state(&app)?;
    let conn = lib.conn.lock().unwrap();
    downloads::catalog(&conn, dl.dir(), &server)
}

/// The app password was revoked on the server: its downloads go from the device.
#[tauri::command]
pub fn download_forget(app: AppHandle, server: String) -> Result<(), String> {
    let (lib, dl) = dl_state(&app)?;
    dl.set_token(&server, None);
    let conn = lib.conn.lock().unwrap();
    downloads::forget_server(&conn, dl.dir(), &server)
}
