// Tests of scripts/version.mjs, on copies of the repository's real files: node --test "scripts/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { FILES, checkVersions, readVersions, setVersion } from "./version.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "audium-version-"));
  for (const [file] of FILES) {
    cpSync(join(REPO, file), join(root, file), { recursive: true });
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = (file) => readFileSync(join(root, file), "utf8");
const versions = () => new Set(readVersions(root).map((f) => f.version));

test("the repository has one version everywhere", () => {
  assert.deepEqual(checkVersions(REPO), []);
});

test("set writes the version into every place and changes nothing else", () => {
  const before = Object.fromEntries(FILES.map(([file]) => [file, read(file)]));
  setVersion(root, "9.8.7");
  assert.deepEqual(versions(), new Set(["9.8.7"]));
  for (const [file, patterns] of FILES) {
    const old = before[file].split("\n");
    const now = read(file).split("\n");
    assert.equal(now.length, old.length, file);
    const changed = now.filter((line, i) => line !== old[i]);
    assert.equal(changed.length, patterns.length, `${file}: ${changed.join(" | ")}`);
    assert.ok(changed.every((line) => line.includes("9.8.7")), file);
  }
});

test("set refuses something that is no version", () => {
  assert.throws(() => setVersion(root, "v1.2"), /no version/);
  assert.throws(() => setVersion(root, "1.2.3\nx"), /no version/);
});

test("set accepts a pre-release", () => {
  setVersion(root, "1.0.0-rc.1");
  assert.deepEqual(versions(), new Set(["1.0.0-rc.1"]));
});

test("check names every file when the app is behind", () => {
  setVersion(root, "0.3.0");
  const tauri = "app/src-tauri/tauri.conf.json";
  writeFileSync(join(root, tauri), read(tauri).replace('"version": "0.3.0"', '"version": "0.2.9"'));
  const problems = checkVersions(root);
  assert.match(problems[0], /same version/);
  assert.ok(problems.includes(`  ${tauri}: 0.2.9`));
  assert.ok(problems.includes("  backend/pyproject.toml: 0.3.0"));
});

test("check compares server and app tags with the version", () => {
  setVersion(root, "0.3.0");
  assert.deepEqual(checkVersions(root, "v0.3.0"), []);
  assert.deepEqual(checkVersions(root, "app-v0.3.0"), []);
  assert.match(checkVersions(root, "app-v0.3.1")[0], /does not match version 0.3.0/);
  assert.match(checkVersions(root, "release-1")[0], /no release tag/);
});

test("a file whose layout changed fails instead of being skipped", () => {
  const lock = "app/src-tauri/Cargo.lock";
  writeFileSync(join(root, lock), read(lock).replace('name = "audium-app"', 'name = "audium-desktop"'));
  assert.throws(() => readVersions(root), new RegExp(`${lock.replaceAll(".", "\\.")}: expected the version once, found 0`));
  assert.throws(() => setVersion(root, "1.0.0"), /Cargo\.lock/);
});

test("set writes nothing when one file does not fit", () => {
  const before = Object.fromEntries(FILES.map(([file]) => [file, read(file)]));
  const lock = "app/src-tauri/Cargo.lock";
  writeFileSync(join(root, lock), read(lock).replace('name = "audium-app"', 'name = "audium-desktop"'));
  assert.throws(() => setVersion(root, "1.0.0"), /Cargo\.lock/);
  for (const [file] of FILES.filter(([f]) => f !== lock)) assert.equal(read(file), before[file], file);
});

test("Windows line endings work too", () => {
  for (const [file] of FILES) writeFileSync(join(root, file), read(file).replaceAll("\n", "\r\n"));
  setVersion(root, "1.2.3");
  assert.deepEqual(versions(), new Set(["1.2.3"]));
});

test("the command line shows, checks and refuses unknown commands", () => {
  const run = (...args) => spawnSync(process.execPath, [join(REPO, "scripts/version.mjs"), ...args], { encoding: "utf8" });
  const version = readVersions(REPO)[0].version;
  assert.equal(run().stdout.trim(), version);
  assert.equal(run("check", `app-v${version}`).status, 0);
  const wrong = run("check", "v0.0.0");
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /does not match/);
  assert.equal(run("set", "nonsense").status, 1);
  assert.equal(run("bump").status, 2);
});

test("the command line also works through a symlink or junction", () => {
  // Node resolves the main module's own URL to the real path, but not process.argv[1].
  const link = join(root, "linked-scripts");
  symlinkSync(join(REPO, "scripts"), link, "junction");
  const wrong = spawnSync(process.execPath, [join(link, "version.mjs"), "check", "v0.0.0"], { encoding: "utf8" });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /does not match/);
});
