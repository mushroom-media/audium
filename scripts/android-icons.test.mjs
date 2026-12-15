// Tests of scripts/android-icons.mjs: node --test "scripts/*.test.mjs"
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

import { ICONS, NOTIFICATION_ICON, TAURI_ICONS, applyIcons, checkApk, iconFiles, readZip } from "./android-icons.mjs";

const PLUGIN_RES = fileURLToPath(new URL("../app/plugin/android/src/main/res", import.meta.url));
let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "audium-icons-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A ZIP archive like an APK: entries [name, content], deflated unless they are PNGs (as aapt2). */
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const data = Buffer.from(content);
    const deflate = !name.endsWith(".png");
    const stored = deflate ? deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(deflate ? 8 : 0, 8);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(stored.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(crc32(data), 16);
    entry.writeUInt32LE(stored.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(header, nameBytes, stored);
    central.push(entry, nameBytes);
    offset += header.length + nameBytes.length + stored.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * An APK as a debug build makes it from the repository's icons: density folders get "-v4", values
 * go into resources.arsc.
 */
function apkWithIcons(icons = ICONS, extra = []) {
  const entries = iconFiles(icons).filter(([dir]) => dir !== "values").map(([dir, file]) => [
    `res/${/dpi$/.test(dir) ? `${dir}-v4` : dir}/${file}`,
    readFileSync(join(icons, dir, file)),
  ]);
  return zip([["AndroidManifest.xml", "manifest"], [NOTIFICATION_ICON, "<vector/>"], ...entries, ...extra]);
}

test("readZip reads stored and deflated entries", () => {
  const files = readZip(zip([["a.png", "picture"], ["res/b.xml", "x".repeat(1000)]]));
  assert.deepEqual([...files.keys()], ["a.png", "res/b.xml"]);
  assert.equal(files.get("a.png").toString(), "picture");
  assert.equal(files.get("res/b.xml").toString(), "x".repeat(1000));
  assert.throws(() => readZip(Buffer.from("no zip at all, not even close to one")), /not a ZIP/);
});

test("an APK built with the repository's icons passes", () => {
  assert.deepEqual(checkApk(apkWithIcons()), []);
});

test("an APK with Tauri's icon fails, also under another name", () => {
  const tauri = Buffer.from("Tauri's blue and yellow circles");
  const hashes = new Set([createHash("sha256").update(tauri).digest("hex")]);
  assert.deepEqual(checkApk(apkWithIcons(ICONS, [["res/mipmap-hdpi-v4/other.png", tauri]]), ICONS, hashes), [
    "Tauri's icon: res/mipmap-hdpi-v4/other.png",
  ]);
});

test("a release APK has shortened names: only Tauri's icons are searched for", () => {
  const tauri = Buffer.from("Tauri's blue and yellow circles");
  const hashes = new Set([createHash("sha256").update(tauri).digest("hex")]);
  const release = { byName: false };
  assert.deepEqual(checkApk(zip([["res/Ab.png", "audium's, under a short name"]]), ICONS, hashes, release), []);
  assert.deepEqual(checkApk(zip([["res/Ab.png", tauri]]), ICONS, hashes, release), ["Tauri's icon: res/Ab.png"]);
});

test("an APK without audium's icons, or with other pictures under their names, fails", () => {
  const apk = zip([["res/mipmap-hdpi-v4/ic_launcher.png", "another picture"]]);
  const problems = checkApk(apk);
  assert.ok(problems.includes("not audium's icon: res/mipmap-hdpi-v4/ic_launcher.png"), problems.join("\n"));
  assert.ok(problems.includes("missing: mipmap-anydpi-v26/ic_launcher.xml"), problems.join("\n"));
  assert.ok(problems.includes("missing: mipmap-xxxhdpi/ic_launcher_round.png"), problems.join("\n"));
  assert.ok(problems.includes(`missing: ${NOTIFICATION_ICON} (notification icon)`), problems.join("\n"));
  assert.deepEqual(checkApk(apk, join(root, "nothing")).slice(0, 1), [`no audium icons in ${join(root, "nothing")}`]);
});

test("the repository has every icon Android needs, none of them Tauri's", () => {
  const files = iconFiles().map(([dir, file]) => `${dir}/${file}`);
  for (const density of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
    assert.ok(files.includes(`mipmap-${density}/ic_launcher.png`), density);
    assert.ok(files.includes(`mipmap-${density}/ic_launcher_round.png`), density);
  }
  for (const file of [
    "mipmap-anydpi-v26/ic_launcher.xml",
    "mipmap-anydpi-v26/ic_launcher_round.xml",
    "drawable/ic_launcher_foreground.xml",
    "values/ic_launcher_background.xml",
  ]) {
    assert.ok(files.includes(file), file);
  }
  for (const [dir, file] of iconFiles()) {
    const hash = createHash("sha256").update(readFileSync(join(ICONS, dir, file))).digest("hex");
    assert.ok(!TAURI_ICONS.has(hash), `${dir}/${file}`);
  }
});

test("the adaptive icon has a separate background and foreground, also for themed icons", () => {
  for (const file of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
    const xml = readFileSync(join(ICONS, "mipmap-anydpi-v26", file), "utf8");
    assert.match(xml, /<background android:drawable="@color\/ic_launcher_background"/, file);
    assert.match(xml, /<foreground android:drawable="@drawable\/ic_launcher_foreground"/, file);
    assert.match(xml, /<monochrome android:drawable="@drawable\/ic_launcher_foreground"/, file);
  }
});

/** The bars of a vector drawable: [x, y, width, height] from the paths make_icons.py writes. */
function bars(xml) {
  const pill = /M([\d.]+),([\d.]+) A([\d.]+),[\d.]+ 0 0 1 ([\d.]+),[\d.]+ L[\d.]+,([\d.]+)/g;
  return [...xml.matchAll(pill)].map((m) => {
    const [x, top, r, right, bottom] = m.slice(1).map(Number);
    return [x, top - r, right - x, bottom + r - (top - r)];
  });
}

test("the bars of the adaptive icon lie in its safe zone, so no mask cuts them", () => {
  const xml = readFileSync(join(ICONS, "drawable/ic_launcher_foreground.xml"), "utf8");
  assert.match(xml, /android:viewportWidth="108"/);
  const found = bars(xml);
  assert.equal(found.length, 4);
  // Android shows at least the circle of 66 of the 108 dp in the middle, whatever the mask.
  for (const [x, y, w, h] of found) {
    for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
      assert.ok(Math.hypot(cx - 54, cy - 54) < 33, `corner ${cx},${cy}`);
    }
  }
});

test("the notification icon is audium's bars, white on transparent", () => {
  const xml = readFileSync(join(PLUGIN_RES, "drawable/audium_notification.xml"), "utf8");
  assert.equal(bars(xml).length, 4);
  assert.deepEqual([...new Set(xml.match(/android:fillColor="[^"]*"/g))], ['android:fillColor="#FFFFFFFF"']);
  const service = readFileSync(
    fileURLToPath(new URL("../app/plugin/android/src/main/java/io/github/mushroommedia/audium/plugin/PlaybackService.kt", import.meta.url)),
    "utf8",
  );
  assert.match(service, /setSmallIcon\(R\.drawable\.audium_notification\)/);
});

/** A generated project as `tauri android init` leaves it, reduced to what matters here. */
function generatedProject() {
  const main = join(root, "gen/android/app/src/main");
  const files = {
    "AndroidManifest.xml": '<application\n        android:icon="@mipmap/ic_launcher"\n        android:label="@string/app_name">',
    "res/drawable/ic_launcher_background.xml": "tauri",
    "res/drawable-v24/ic_launcher_foreground.xml": "tauri",
    "res/mipmap-hdpi/ic_launcher.png": "tauri",
    "res/mipmap-hdpi/ic_launcher_foreground.png": "tauri",
    "res/mipmap-hdpi/ic_launcher_round.png": "tauri",
    "res/values/colors.xml": "<resources/>",
    "res/layout/activity_main.xml": "<layout/>",
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(main, file, ".."), { recursive: true });
    writeFileSync(join(main, file), content);
  }
  return join(root, "gen/android");
}

const tree = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(dir.length + 1).replaceAll("\\", "/"))
    .sort();

test("apply replaces every launcher icon of the template and keeps the rest", () => {
  const project = generatedProject();
  applyIcons(project);
  const res = join(project, "app/src/main/res");
  const launcher = tree(res).filter((f) => f.split("/")[1].startsWith("ic_launcher"));
  assert.deepEqual(launcher, iconFiles().map(([dir, file]) => `${dir}/${file}`).sort());
  for (const [dir, file] of iconFiles()) {
    assert.ok(readFileSync(join(res, dir, file)).equals(readFileSync(join(ICONS, dir, file))), `${dir}/${file}`);
  }
  assert.equal(readFileSync(join(res, "values/colors.xml"), "utf8"), "<resources/>");
  assert.equal(readFileSync(join(res, "layout/activity_main.xml"), "utf8"), "<layout/>");
});

test("apply declares the round icon in the manifest, once", () => {
  const project = generatedProject();
  applyIcons(project);
  applyIcons(project);
  const manifest = readFileSync(join(project, "app/src/main/AndroidManifest.xml"), "utf8");
  assert.equal(
    manifest,
    '<application\n        android:icon="@mipmap/ic_launcher"\n        android:roundIcon="@mipmap/ic_launcher_round"\n        android:label="@string/app_name">',
  );
});

test("apply fails loudly when the manifest has no launcher icon", () => {
  const project = generatedProject();
  writeFileSync(join(project, "app/src/main/AndroidManifest.xml"), "<application>");
  assert.throws(() => applyIcons(project), /android:icon="@mipmap\/ic_launcher" not found/);
});
