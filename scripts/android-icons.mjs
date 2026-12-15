// The Android app's icon. `tauri android init` generates the Android project
// (app/src-tauri/gen/android, not in the repository) with Tauri's own icon, and nothing replaced it:
// phones showed Tauri's logo. The audium icons are kept in app/src-tauri/icons/android (made by
// frontend/scripts/make_icons.py) and copied into the generated project after every init.
//
//   node scripts/android-icons.mjs apply <gen/android>   replaces Tauri's launcher icons by audium's
//   node scripts/android-icons.mjs check <apk>           fails if the APK lacks audium's icons or
//                                                        holds Tauri's; CI runs both (app.yml)
import { copyFileSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

export const ICONS = fileURLToPath(new URL("../app/src-tauri/icons/android", import.meta.url));
// The small icon of the playback notification, in the plugin (app/plugin): white on transparent.
export const NOTIFICATION_ICON = "res/drawable/audium_notification.xml";

// SHA-256 of the launcher icons in Tauri's Android template (@tauri-apps/cli 2.13.0): Tauri's logo.
// None of them may reach an APK, also not under another name.
export const TAURI_ICONS = new Set([
  "75322a261ba38a23a25647af0d1298f204f3b3fafd317b8122a1b9a1f38284ff", // mdpi ic_launcher(_round)
  "320e552422179b81dae014ee6cc00561bd6e7455767b28f5518b8862a8c7987c", // hdpi
  "44e5c3dc1dfb392f65e3dbcc9b986d30f10dd95b57e306657e56281b572fa684", // xhdpi
  "0b250fc4451dfd1e5a41128234d93225726a2984448b0b966af25677b167d8de", // xxhdpi
  "dae1ff05b101efea50e4b622fe6a3af8ba8f761162fa7c4fd864adc7cb39eeac", // xxxhdpi
  "2425d59d27578f75ca97d31d9ae8385898badce3d6a1774bfc2f0fd191dc12c7", // ic_launcher_foreground mdpi
  "7a9ae0632bfe5b28a1e6e9a7b38982fef62be07c95de46c26bd4f901ac6b9753", // hdpi
  "b1d19b8b78d0ed6903dd35b7640afba29b4cf02f3780e0d1cd46d9ebcbc93695", // xhdpi
  "ab9397c9827aef4b3a1f1f917fc722d54abcf26488880c8bf9c724d1e59ab905", // xxhdpi
  "27cf0cdbc78bec8b9a14eaedb084c541a3c191fe5db89766e831fbfd21ce955d", // xxxhdpi
]);

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** The icon files as [resource folder, file name], e.g. ["mipmap-hdpi", "ic_launcher.png"]. */
export function iconFiles(icons = ICONS) {
  return readdirSync(icons, { withFileTypes: true })
    .filter((dir) => dir.isDirectory())
    .flatMap((dir) => readdirSync(join(icons, dir.name)).map((file) => [dir.name, file]))
    .sort();
}

/**
 * Replaces the launcher icons of a generated Android project (gen/android) by audium's: removes
 * every ic_launcher* resource of the template (Tauri's adds drawable-v24/ic_launcher_foreground.xml,
 * which would win over ours on every phone), copies ours in and declares the round icon in the
 * manifest, which the template leaves out.
 */
export function applyIcons(project, icons = ICONS) {
  const main = join(project, "app/src/main");
  const res = join(main, "res");
  for (const dir of readdirSync(res, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const file of readdirSync(join(res, dir.name)).filter((f) => f.startsWith("ic_launcher"))) {
      rmSync(join(res, dir.name, file));
    }
  }
  for (const [dir, file] of iconFiles(icons)) {
    mkdirSync(join(res, dir), { recursive: true });
    copyFileSync(join(icons, dir, file), join(res, dir, file));
  }
  const manifestFile = join(main, "AndroidManifest.xml");
  const manifest = readFileSync(manifestFile, "utf8");
  if (!manifest.includes("android:roundIcon=")) {
    const icon = /^(\s*)android:icon="@mipmap\/ic_launcher"/m;
    if (!icon.test(manifest)) throw new Error(`${manifestFile}: android:icon="@mipmap/ic_launcher" not found`);
    writeFileSync(manifestFile, manifest.replace(icon, '$&\n$1android:roundIcon="@mipmap/ic_launcher_round"'));
  }
}

/** The files of a ZIP archive (an APK is one) as a Map from name to content. */
export function readZip(data) {
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a ZIP file (APK)");
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw new Error("broken ZIP directory");
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const local = data.readUInt32LE(at + 42);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const raw = data.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error(`${name}: unknown ZIP compression ${method}`);
    files.set(name, method === 8 ? inflateRawSync(raw) : raw);
  }
  return files;
}

/**
 * What is wrong with the icons of an APK, as messages (none: all right). Each audium icon must be
 * in it: the pictures byte for byte (a debug build does not recompress PNGs), the XML resources
 * (compiled, so not comparable) by name. Density folders get "-v4" in an APK; values (the
 * background colour) go into resources.arsc, and the build fails without them. No file may be one
 * of Tauri's icons.
 */
export function checkApk(apk, icons = ICONS, tauri = TAURI_ICONS, { byName = true } = {}) {
  const files = readZip(apk);
  const problems = [];
  let expected = [];
  // A release build shortens the resource paths (res/mipmap-hdpi-v4/ic_launcher.png becomes
  // res/Ab.png), so there is nothing to look for by name: only Tauri's icons are searched for.
  if (byName) {
    try {
      expected = iconFiles(icons);
    } catch {
      problems.push(`no audium icons in ${icons}`);
    }
  }
  for (const [dir, file] of expected.filter(([dir]) => dir !== "values")) {
    const entry = [`res/${dir}/${file}`, `res/${dir}-v4/${file}`].find((name) => files.has(name));
    if (!entry) {
      problems.push(`missing: ${dir}/${file}`);
    } else if (file.endsWith(".png") && !files.get(entry).equals(readFileSync(join(icons, dir, file)))) {
      problems.push(`not audium's icon: ${entry}`);
    }
  }
  if (byName && !files.has(NOTIFICATION_ICON)) problems.push(`missing: ${NOTIFICATION_ICON} (notification icon)`);
  for (const [name, data] of files) {
    if (tauri.has(sha256(data))) problems.push(`Tauri's icon: ${name}`);
  }
  return problems;
}

function main([command, path, flag]) {
  if (command === "apply" && path) {
    applyIcons(path);
    console.log(`audium icons copied into ${path}`);
  } else if (command === "check" && path && [undefined, "--release"].includes(flag)) {
    const release = flag === "--release";
    const problems = checkApk(readFileSync(path), ICONS, TAURI_ICONS, { byName: !release });
    for (const problem of problems) console.log(`::error::${problem}`);
    if (problems.length) {
      console.log(`${path}: wrong app icon. Was "node scripts/android-icons.mjs apply" run after "tauri android init"?`);
      process.exitCode = 1;
    } else {
      console.log(release ? `${path}: none of Tauri's icons` : `${path}: audium's icons, none of Tauri's`);
    }
  } else {
    console.error("usage: node scripts/android-icons.mjs apply <gen/android> | check <apk> [--release]");
    process.exitCode = 2;
  }
}

// process.argv[1] as typed: through a symlink or junction they differ.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  main(process.argv.slice(2));
}
