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
    "check_permissions",
    "request_permissions",
    "register_listener",
    "remove_listener",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
