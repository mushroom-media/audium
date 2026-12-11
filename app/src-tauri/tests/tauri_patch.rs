//! The patched tauri (app/patches/README.md) is the one that is built, and it still carries the
//! patch: a command's answer is `window.__TAURI_INTERNALS__?.runCallback(…)`, so an answer that
//! reaches a page being reloaded (no `__TAURI_INTERNALS__` yet) is dropped instead of throwing.
//! The Android e2e test (frontend/e2e/android/reload.android.ts) checks the behaviour; this test
//! fails at once if an update of the vendored crate loses the change or the patch is unhooked.

use std::fs;
use std::path::Path;

fn read(path: &str) -> String {
    let full = Path::new(env!("CARGO_MANIFEST_DIR")).join(path);
    fs::read_to_string(&full).unwrap_or_else(|e| panic!("{}: {e}", full.display()))
}

#[test]
fn every_answer_to_the_page_is_guarded() {
    let src = read("../patches/tauri/src/ipc/format_callback.rs");
    assert!(
        src.contains(r#"format!("window.__TAURI_INTERNALS__?.runCallback({callback_id}, {js})")"#),
        "the guarded answer is gone from the vendored tauri"
    );
    assert!(
        !src.contains("window.__TAURI_INTERNALS__.runCallback("),
        "an unguarded runCallback is back in the vendored tauri"
    );
}

#[test]
fn the_build_uses_the_vendored_tauri() {
    let manifest = read("Cargo.toml");
    assert!(manifest.contains(r#"tauri = { path = "../patches/tauri" }"#));
    // A patched crate has no source in the lockfile; one from crates.io would have one.
    let lock = read("Cargo.lock").replace("\r\n", "\n");
    let tauri = lock
        .split("[[package]]")
        .find(|p| p.contains("\nname = \"tauri\"\n"))
        .expect("tauri in Cargo.lock");
    assert!(
        !tauri.contains("source ="),
        "tauri comes from a registry, not app/patches/tauri"
    );
    assert!(
        tauri.contains("version = \"2.12.7\""),
        "the patch is made for tauri 2.12.7"
    );
}
