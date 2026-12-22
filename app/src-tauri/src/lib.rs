//! The audium app: the Svelte frontend (built with `--mode app`) in a Tauri window. It talks to
//! the audium server only over HTTP (see frontend/src/lib/api.ts); the only Rust commands are the
//! app's own updates (src/update.rs). On Android the music plays in a native service
//! (../plugin). The window has no system title bar: on Windows and Linux the frontend draws its
//! own with the window buttons (frontend/src/lib/components/WindowFrame.svelte,
//! tauri.windows.conf.json, tauri.linux.conf.json); on macOS the page reaches up under the title
//! bar and keeps the system's buttons (tauri.macos.conf.json). It uses the window permissions in
//! capabilities/desktop.json (capabilities/android.json on Android).

/// Music on this device, without a server.
mod local;
#[cfg(windows)]
mod recover;
#[cfg(desktop)]
mod update;

/// What the window state keeps: not the title bar (that comes from the config, none of the
/// system's; a saved state of an older version would bring the system title bar back), and not
/// whether it is shown: `open_main` shows it, the way it was before a restart for an update.
#[cfg(desktop)]
pub(crate) const WINDOW_STATE: tauri_plugin_window_state::StateFlags =
    tauri_plugin_window_state::StateFlags::all()
        .difference(tauri_plugin_window_state::StateFlags::DECORATIONS)
        .difference(tauri_plugin_window_state::StateFlags::VISIBLE);

/// Opens the main window (on the desktop it is not created from the config, `"create": false`
/// in tauri.<platform>.conf.json): in front as usual, or as it was before the app restarted
/// itself for an update, behind the other windows without taking the focus, or minimized. All
/// through Tauri, so the window's own idea of being shown stays right.
#[cfg(desktop)]
fn open_main(app: &tauri::AppHandle, relaunch: Option<update::Relaunch>) -> tauri::Result<()> {
    let relaunch = relaunch.unwrap_or_default();
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == "main").cloned() else {
        return Ok(());
    };
    // Behind the others or minimized: shown as it is created, without activating it (a later
    // show() would bring it to the front and take the keyboard), then minimized if it was.
    // Otherwise hidden at first, so the window state (size, place, maximized) is in place before
    // it shows.
    let quiet = relaunch.background || relaunch.minimized;
    // Behind the others: shown as it is created, without activating it (a later show() would
    // bring it to the front). Otherwise hidden at first, so the window state (size, place,
    // maximized) is in place before it shows; minimized before it shows, so it never comes up.
    let behind = relaunch.background && !relaunch.minimized;
    let window = tauri::WebviewWindowBuilder::from_config(app, &config)?
        .visible(behind)
        .focused(!quiet)
        .build()?;
    if behind {
        return Ok(());
    }
    if relaunch.minimized {
        window.minimize()?;
    }
    window.show()?;
    if !quiet {
        window.set_focus()?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::HowToUpdate(update::Mode::detect()))
        .manage(update::Pending::default())
        .manage(update::Checking::default())
        .invoke_handler(tauri::generate_handler![
            update::update_mode,
            update::update_ready,
            update::update_now,
            update::update_check,
            update::update_idle_restart,
            local::local_roots,
            local::local_add_root,
            local::local_remove_root,
            local::local_status,
            local::local_scan,
            local::local_request,
            local::local_pick_folder,
            local::download_auth,
            local::download_pause,
            local::download_add,
            local::download_remove,
            local::download_state,
            local::download_clear,
            local::download_catalog,
            local::download_forget,
            local::download_heard,
            local::download_auto_state
        ]);
    // Phones: only the local music's commands (one handler per app; the desktop's has them too).
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        local::local_roots,
        local::local_add_root,
        local::local_remove_root,
        local::local_status,
        local::local_scan,
        local::local_request,
        local::local_pick_folder,
        local::download_auth,
        local::download_pause,
        local::download_add,
        local::download_remove,
        local::download_state,
        local::download_clear,
        local::download_catalog,
        local::download_forget,
        local::download_heard,
        local::download_auto_state
    ]);

    // A second start brings the open window to the front instead of a second player.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    // Android: the music plays in a service of its own, with the notification and media buttons
    // (../plugin, frontend/src/lib/native.ts).
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_audium::init());

    // Links to other sites (the repository in Settings > About) open in the system browser.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_opener::init());

    // Size and position of the window as they were when it was closed (see WINDOW_STATE).
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(WINDOW_STATE)
            .build(),
    );

    builder
        .setup(|_app| {
            // First: exits the app when an update from last time is installed now, before there is
            // a window at all.
            #[cfg(windows)]
            update::install_left_over(_app.handle());
            {
                use tauri::Manager;
                // The local music's database; without it the app still works with a server.
                match local::Library::open(_app.handle()) {
                    Ok(lib) => {
                        // Downloads from a server live in the same database (local/downloads.rs).
                        _app.manage(lib.downloads());
                        _app.manage(lib);
                        local::start_downloads(_app.handle());
                    }
                    Err(e) => eprintln!("local library not available: {e}"),
                }
            }
            #[cfg(desktop)]
            open_main(_app.handle(), update::take_relaunch(_app.handle()))?;
            #[cfg(windows)]
            {
                use tauri::Manager;
                if let Some(window) = _app.get_webview_window("main") {
                    recover::reload_when_renderer_fails(&window);
                }
            }
            #[cfg(desktop)]
            update::watch(_app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running audium")
        .run(|_app, _event| {
            #[cfg(windows)]
            if let tauri::RunEvent::Exit = _event {
                update::install_on_exit(_app);
            }
        });
}
