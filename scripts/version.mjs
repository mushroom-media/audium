// One version for the server, the web UI and the desktop app, so that a glance at
// Settings > About shows which one is behind (docs/development.md, Releasing).
//
//   node scripts/version.mjs                 the current version
//   node scripts/version.mjs set 0.2.2       writes it into every file below
//   node scripts/version.mjs check [tag]     fails if the files differ, or differ from the tag
//                                            (v0.2.2 or app-v0.2.2); CI runs it
//
// The files are edited as text, only the version: the rest (formatting, other entries in the
// lockfiles) stays byte for byte, and no npm or cargo is needed.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

// The version's place in each file: a pattern with the version as its second group. Each must
// match exactly once, so a changed file layout fails loudly instead of being skipped.
// The top level of a JSON file: before its first nested object.
const jsonTop = /^(\{[^{}]*?"version": ")([^"]*)(")/;
const lockRoot = /("packages": \{\s*"": \{\s*"name": "[^"]*",\s*"version": ")([^"]*)(")/;
const tomlPackage = /(^\[(?:project|package)\]\r?\n(?:[^[\r\n][^\n]*\n)*?version = ")([^"]*)(")/m;

export const FILES = [
  ["backend/pyproject.toml", [tomlPackage]],
  ["backend/audium/__init__.py", [/^(__version__ = ")([^"]*)(")/m]],
  ["frontend/package.json", [jsonTop]],
  ["frontend/package-lock.json", [jsonTop, lockRoot]],
  ["app/package.json", [jsonTop]],
  ["app/package-lock.json", [jsonTop, lockRoot]],
  ["app/src-tauri/tauri.conf.json", [jsonTop]],
  ["app/src-tauri/Cargo.toml", [tomlPackage]],
  ["app/src-tauri/Cargo.lock", [/(\[\[package\]\]\r?\nname = "audium-app"\r?\nversion = ")([^"]*)(")/]],
];

function locate(text, pattern, file) {
  const found = [...text.matchAll(new RegExp(pattern.source, pattern.flags.replace("g", "") + "g"))];
  if (found.length !== 1) {
    throw new Error(`${file}: expected the version once, found ${found.length} (pattern ${pattern})`);
  }
  return found[0];
}

/** Every place of the version: [{file, version}], in the order of FILES. */
export function readVersions(root) {
  return FILES.flatMap(([file, patterns]) => {
    const text = readFileSync(join(root, file), "utf8");
    return patterns.map((p) => ({ file, version: locate(text, p, file)[2] }));
  });
}

/** Writes `version` into every file; into none if one of them does not fit. */
export function setVersion(root, version) {
  if (!SEMVER.test(version)) throw new Error(`"${version}" is no version like 0.2.2`);
  // All files first, then the writes: a failure must not leave half of them at the new version.
  const updated = FILES.map(([file, patterns]) => {
    const path = join(root, file);
    let text = readFileSync(path, "utf8");
    for (const p of patterns) {
      locate(text, p, file);
      text = text.replace(p, (_, before, _old, after) => before + version + after);
    }
    return [path, text];
  });
  for (const [path, text] of updated) writeFileSync(path, text);
}

/** The problems: differing versions, or a tag (v1.2.3, app-v1.2.3) of another version. */
export function checkVersions(root, tag = "") {
  const found = readVersions(root);
  const versions = [...new Set(found.map((f) => f.version))];
  const problems = [];
  if (versions.length > 1) {
    problems.push(
      "Server, web UI and app must have the same version (node scripts/version.mjs set <version>):",
      ...found.map((f) => `  ${f.file}: ${f.version}`),
    );
  }
  if (tag) {
    const tagged = /^(?:app-)?v(.+)$/.exec(tag)?.[1];
    if (!tagged) problems.push(`Tag ${tag} is no release tag (v1.2.3 or app-v1.2.3)`);
    else if (versions.length === 1 && tagged !== versions[0]) {
      problems.push(`Tag ${tag} does not match version ${versions[0]} in the files`);
    }
  }
  return problems;
}

function main([command = "show", arg = ""]) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  if (command === "show") {
    console.log([...new Set(readVersions(root).map((f) => f.version))].join(" / "));
  } else if (command === "set") {
    setVersion(root, arg);
    console.log(`Version ${arg} set in ${FILES.length} files. Next: CHANGELOG.md, then commit and tag (docs/development.md).`);
  } else if (command === "check") {
    const problems = checkVersions(root, arg);
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exitCode = 1;
    } else {
      console.log(`Version ${readVersions(root)[0].version} everywhere${arg ? `, matches ${arg}` : ""}.`);
    }
  } else {
    console.error("Usage: node scripts/version.mjs [show | set <version> | check [tag]]");
    process.exitCode = 2;
  }
}

// Run as a command, not imported by the tests. Node gives this module its real path, but
// process.argv[1] as typed: through a symlink or junction they differ.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
