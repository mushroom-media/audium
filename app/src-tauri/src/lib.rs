//! The audium app: the Svelte frontend (built with `--mode app`) in a Tauri window. It talks to
//! the audium server only over HTTP (see frontend/src/lib/api.ts); the only Rust commands are the
//! app's own updates (src/update.rs). On Android the music plays in a native service
//! (../plugin). The window has no system title bar: on Windows and Linux the frontend draws its
//! own with the window buttons (frontend/src/lib/components/WindowFrame.svelte,
//! tauri.windows.conf.json, tauri.linux.conf.json); on macOS the page reaches up under the title
//! bar and keeps the system's buttons (tauri.macos.conf.json). It uses the window permissions in
//! capabilities/desktop.json (capabilities/android.json on Android).

#[cfg(windows)]
mod recover;
#[cfg(desktop)]
mod update;

/// What the window state keeps: not the title bar (that comes from the config, none of the
/// system's; a saved state of an older version would bring the system title bar back), and not
/// whether it is shown: the window starts hidden and `show_main` shows it, the way it was before
/// a restart for an update.
#[cfg(desktop)]
pub(crate) const WINDOW_STATE: tauri_plugin_window_state::StateFlags =
    tauri_plugin_window_state::StateFlags::all()
        .difference(tauri_plugin_window_state::StateFlags::DECORATIONS)
        .difference(tauri_plugin_window_state::StateFlags::VISIBLE);

/// Shows the main window: in front, or as it was before the app restarted itself for an update
/// (minimized, or behind the other windows without taking the focus).
#[cfg(desktop)]
fn show_main(app: &tauri::AppHandle, relaunch: Option<update::Relaunch>) {
    use tauri::Manager;
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let relaunch = relaunch.unwrap_or_default();
    #[cfg(windows)]
    if relaunch.minimized || relaunch.background {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            ShowWindow, SW_SHOWMINNOACTIVE, SW_SHOWNOACTIVATE,
        };
        if let Ok(hwnd) = window.hwnd() {
            let how = if relaunch.minimized {
                SW_SHOWMINNOACTIVE
            } else {
                SW_SHOWNOACTIVATE
            };
            unsafe { ShowWindow(hwnd.0 as _, how) };
            return;
        }
    }
    let _ = window.show();
    if relaunch.minimized {
        let _ = window.minimize();
    } else if !relaunch.background {
        let _ = window.set_focus();
    }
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
            update::update_idle_restart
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
            #[cfg(windows)]
            {
                use tauri::Manager;
                // First: exits the app when an update from last time is installed now.
                update::install_left_over(_app.handle());
                if let Some(window) = _app.get_webview_window("main") {
                    recover::reload_when_renderer_fails(&window);
                }
            }
            // The window was created hidden (tauri.conf.json): shown now, after a left-over update
            // had its chance to install first.
            #[cfg(desktop)]
            show_main(_app.handle(), update::take_relaunch(_app.handle()));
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
