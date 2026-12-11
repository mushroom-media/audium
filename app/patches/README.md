# Patched crates

Crates the app builds in a changed form, hooked in through `[patch.crates-io]` in
`app/src-tauri/Cargo.toml`. Each one is the crate as published on crates.io (its own commit),
with audium's change in a commit of its own on top. The tests in
`app/src-tauri/tests/tauri_patch.rs` fail if the change or the hook-up gets lost.

## tauri 2.12.7 (`tauri/`)

**Change:** `src/ipc/format_callback.rs` (`format_raw_js`) answers a command with
`window.__TAURI_INTERNALS__?.runCallback(…)` instead of `window.__TAURI_INTERNALS__.runCallback(…)`.
The crate's own tests in that file are adjusted to match. Nothing else changes. The licence files
(`LICENSE-APACHE-2.0`, `LICENSE-MIT`) come with the crate.

**Why:** a command that is still running while the page is loaded anew (in the Android app, for
example `set_upcoming` of the player) gets its answer after the old page is gone. Tauri evaluates
it in a page that has no `__TAURI_INTERNALS__` yet, and it threw
`Uncaught TypeError: Cannot read properties of undefined (reading 'runCallback')`. The answer
belonged to the page that is gone, so dropping it loses nothing. The Android e2e test
`frontend/e2e/android/reload.android.ts` reloads while music plays and allows no console warning
or error (ticket "App: runCallback-Fehler nach Neuladen des WebViews", PR #113).

**When it can go:** as soon as a Tauri release has the same guard (or no longer answers a page
that is gone). Then delete `tauri/`, the `[patch.crates-io]` entry and `tests/tauri_patch.rs`,
update tauri, and run the Android e2e test. Until then, an update of tauri means vendoring the new
version the same way (unchanged first, then the change) and checking that the guard is still
needed.
