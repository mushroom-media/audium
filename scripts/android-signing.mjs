// The Android release build: signing and network settings. `tauri android init` generates the
// Android project (app/src-tauri/gen/android, not in the repository) with a release build that is
// neither signed nor allowed to talk to a server over http://. Both are changed after every init,
// as the icons are (scripts/android-icons.mjs).
//
//   node scripts/android-signing.mjs apply <gen/android>   adds the signing config to app/build.gradle.kts
//
// The key never touches the repository: the release job writes the keystore from a secret into a
// file and hands over its path and passwords as environment variables (app.yml). Without them the
// release build stays unsigned, as on a developer's machine.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ENV = ["AUDIUM_KEYSTORE_FILE", "AUDIUM_KEYSTORE_PASSWORD", "AUDIUM_KEY_ALIAS", "AUDIUM_KEY_PASSWORD"];

const SIGNING = `    signingConfigs {
        create("audiumRelease") {
            val keystore = System.getenv("AUDIUM_KEYSTORE_FILE")
            if (!keystore.isNullOrEmpty()) {
                storeFile = file(keystore)
                storePassword = System.getenv("AUDIUM_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("AUDIUM_KEY_ALIAS")
                keyPassword = System.getenv("AUDIUM_KEY_PASSWORD")
            }
        }
    }
`;

// Inside getByName("release"): sign when a keystore was given, and allow http:// to the user's own
// server like the debug build does (audium servers at home often have no HTTPS).
const RELEASE = `            manifestPlaceholders["usesCleartextTraffic"] = "true"
            if (!System.getenv("AUDIUM_KEYSTORE_FILE").isNullOrEmpty()) {
                signingConfig = signingConfigs.getByName("audiumRelease")
            }
`;

/** The build file with signing added; throws if the template is not the one this expects. */
export function patchBuildFile(source) {
  if (source.includes("audiumRelease")) return source; // applied before
  const eol = source.includes("\r\n") ? "\r\n" : "\n"; // a project generated on Windows has CRLF
  const buildTypes = /^[ \t]*buildTypes \{\r?\n/m;
  const release = /^[ \t]*getByName\("release"\) \{\r?\n/m;
  if (!buildTypes.test(source)) throw new Error('build.gradle.kts: "buildTypes {" not found (new Tauri template?)');
  if (!release.test(source)) throw new Error('build.gradle.kts: getByName("release") not found (new Tauri template?)');
  const lines = (text) => text.replace(/\n/g, eol);
  return source.replace(buildTypes, (head) => lines(SIGNING) + head).replace(release, (head) => head + lines(RELEASE));
}

export function applySigning(project) {
  const file = join(project, "app/build.gradle.kts");
  writeFileSync(file, patchBuildFile(readFileSync(file, "utf8")));
}

function main([command, path]) {
  if (command === "apply" && path) {
    applySigning(path);
    console.log(`release signing added to ${path}`);
  } else {
    console.error("usage: node scripts/android-signing.mjs apply <gen/android>");
    process.exitCode = 2;
  }
}

// process.argv[1] as typed: through a symlink or junction they differ.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2));
}
