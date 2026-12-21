// The commands are Kotlin only (android/): JavaScript calls them as `plugin:audium|<command>` and
// Tauri hands them to the Android plugin. Listed here so each gets a permission.
const COMMANDS: &[&str] = &[
    "connect",
    "load",
    "set_upcoming",
    "play",
    "pause",
    "seek",
    "set_volume",
    "stop",
    "state",
    "take_open",
    "set_prefs",
    "set_equalizer",
    "preset_covers_version",
    "set_preset_covers",
    "local_changed",
    "check_permissions",
    "request_permissions",
    "pick_folder",
    "device_name",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
