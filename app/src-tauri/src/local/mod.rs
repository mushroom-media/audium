//! Music on this device, without a server (ticket "Apps: lokale Musik abspielen"): the folders
//! the user chose, scanned into a small database of the app (db.rs, scan.rs) with their covers
//! (cover.rs). The frontend reaches it through the commands below; from step 3 on it answers the
//! pages' requests in the REST API's shapes (frontend/src/lib/source.ts).

pub mod api;
mod cover;
mod db;
mod own;
mod scan;
#[cfg(test)]
mod tests;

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
        Ok(lib)
    }

    /// The pages load covers and the player streams files through the asset protocol: only from
    /// the music folders and the covers, nothing else of the device.
    fn allow_files(&self, app: &AppHandle) {
        let scope = app.asset_protocol_scope();
        let _ = scope.allow_directory(self.covers.dir(), false);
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
    id: i64,
    path: String,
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
    let conn = lib.conn.lock().unwrap();
    let mut stmt = conn
        .prepare("SELECT id, path FROM roots ORDER BY path")
        .map_err(err)?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Root {
                id: r.get(0)?,
                path: r.get(1)?,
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
        scan::add_root(&conn, &path).map_err(|e| match e {
            scan::AddError::Overlaps(other) => format!("overlaps:{other}"),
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
    scan::remove_root(&lib.conn.lock().unwrap(), id).map_err(err)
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

/// A music folder chosen by the user: the system's folder dialog on the desktop; on phones the
/// device's music library (its Music folder, read with the permission for audio). None when the
/// user cancelled.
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
        Ok(Some("/storage/emulated/0/Music".into()))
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
    api::handle(
        &conn,
        &method,
        &path,
        &params.unwrap_or_default(),
        &body.unwrap_or_default(),
    )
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
            scan::scan_all(&conn, &lib.covers, |files| {
                let _ = app.emit("local-scan", serde_json::json!({ "files": files }));
            })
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
