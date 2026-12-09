//! The native parts of the audium app on Android (android/): a playback service with a media
//! session, so music goes on, and resumes from headphones, the notification or the lock screen,
//! while the app is in the background or was ended by Android. The frontend drives it through the
//! commands in build.rs (frontend/src/lib/native.ts). On other platforms the plugin does nothing.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("audium")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("io.github.mushroommedia.audium.plugin", "AudiumPlugin")?;
            Ok(())
        })
        .build()
}
