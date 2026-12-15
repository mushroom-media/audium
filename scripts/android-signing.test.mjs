// The release signing of the Android build: node --test "scripts/*.test.mjs"
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applySigning, patchBuildFile } from "./android-signing.mjs";

// The parts of Tauri's template (@tauri-apps/cli 2.13.0) that the patch hooks into.
const TEMPLATE = `android {
    defaultConfig {
        applicationId = "io.github.mushroommedia.audium"
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
        }
        getByName("release") {
            optimization {
               enable = true
            }
        }
    }
}
`;

test("a signing config reads the key from the environment, before the build types", () => {
  const out = patchBuildFile(TEMPLATE);
  assert.ok(out.indexOf("signingConfigs {") < out.indexOf("buildTypes {"));
  for (const name of ["AUDIUM_KEYSTORE_FILE", "AUDIUM_KEYSTORE_PASSWORD", "AUDIUM_KEY_ALIAS", "AUDIUM_KEY_PASSWORD"]) {
    assert.ok(out.includes(`System.getenv("${name}")`), name);
  }
});

test("the release build is signed only when a keystore is given, and allows http", () => {
  const release = patchBuildFile(TEMPLATE).split('getByName("release") {')[1];
  assert.match(release, /isNullOrEmpty\(\)\) \{\n\s+signingConfig = signingConfigs\.getByName\("audiumRelease"\)/);
  assert.ok(release.includes('manifestPlaceholders["usesCleartextTraffic"] = "true"'));
});

test("the debug build is left alone", () => {
  const debug = patchBuildFile(TEMPLATE).split('getByName("release") {')[0].split('getByName("debug") {')[1];
  assert.ok(!debug.includes("signingConfig"));
});

test("a project with Windows line endings is patched the same", () => {
  const out = patchBuildFile(TEMPLATE.replace(/\n/g, "\r\n"));
  assert.ok(out.includes("audiumRelease"));
  assert.ok(!/[^\r]\n/.test(out), "every line ends in CRLF");
});

test("a second run changes nothing", () => {
  const once = patchBuildFile(TEMPLATE);
  assert.equal(patchBuildFile(once), once);
});

test("a template it does not know fails loudly instead of building unsigned", () => {
  assert.throws(() => patchBuildFile("android {}\n"), /buildTypes/);
  assert.throws(() => patchBuildFile("android {\n    buildTypes {\n    }\n}\n"), /release/);
});

test("applySigning rewrites app/build.gradle.kts of a generated project", () => {
  const project = mkdtempSync(join(tmpdir(), "audium-signing-"));
  mkdirSync(join(project, "app"));
  writeFileSync(join(project, "app/build.gradle.kts"), TEMPLATE);
  applySigning(project);
  assert.ok(readFileSync(join(project, "app/build.gradle.kts"), "utf8").includes("audiumRelease"));
});
