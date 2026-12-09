// What the Android app's WebView needs from the app's manifest (app/plugin): node --test "scripts/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const MANIFEST = new URL("../app/plugin/android/src/main/AndroidManifest.xml", import.meta.url);
const permissions = () => [...readFileSync(MANIFEST, "utf8").matchAll(/<uses-permission\s+android:name="([^"]+)"/g)].map((m) => m[1]);

// navigator.vibrate (the tick when a swipe on a track row passes the point where it queues the
// track, TrackRow.svelte) does nothing in a WebView whose app lacks this permission. Chrome has it.
test("the WebView may vibrate", () => {
  assert.ok(permissions().includes("android.permission.VIBRATE"));
});
