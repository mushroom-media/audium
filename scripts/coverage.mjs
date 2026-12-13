// Diff coverage: of the lines a branch changes, at least THRESHOLD % of those that can be run must
// be run by the tests. Used by scripts/check.mjs (stages backend and frontend); tests in
// coverage.test.mjs. What counts and what is not measured: docs/development.md, "Diff coverage".
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const THRESHOLD = 80;

/** The files each stage measures, as paths in the repository. The same as `coverage.include` in
 * frontend/vite.config.ts and `source` in backend/pyproject.toml. Outside of this is nothing that
 * a unit test runs; inside, only tests and type declarations are left out. */
export const SIDES = {
  backend: {
    prefix: "backend/",
    measures: (file) => /^backend\/audium\/.+\.py$/.test(file),
  },
  frontend: {
    prefix: "frontend/",
    measures: (file) =>
      file === "frontend/public/sw.js" ||
      (/^frontend\/src\/.+\.(ts|js|svelte)$/.test(file) && !/\.(test\.(ts|js)|d\.ts)$/.test(file)),
    // No test renders it, some only read its text: with no lines in the report, the report has lost
    // the files no test imports (see rawTextInTests in vite.config.ts).
    canary: "frontend/src/App.svelte",
  },
};

/** An lcov report as { file in the repository => { line => hits } }. */
export function parseLcov(text, prefix) {
  const files = new Map();
  let lines = null;
  for (const row of text.split(/\r?\n/)) {
    if (row.startsWith("SF:")) {
      const file = prefix + row.slice(3).replaceAll("\\", "/");
      lines = files.get(file) ?? new Map();
      files.set(file, lines);
    } else if (row.startsWith("DA:") && lines) {
      const [line, hits] = row.slice(3).split(",").map(Number);
      lines.set(line, Math.max(hits, lines.get(line) ?? 0));
    } else if (row === "end_of_record") lines = null;
  }
  return files;
}

/** The added and changed lines of `git diff -U0` as { file => Set of line numbers }. */
export function parseDiff(text) {
  const files = new Map();
  let file = null;
  let header = false;
  for (const row of text.split("\n")) {
    if (row.startsWith("diff --git ")) {
      header = true;
      file = null;
    } else if (header && row.startsWith("+++ ")) {
      // git ends a path that has a space with a tab; a deleted file is /dev/null.
      const path = row.slice(4).replace(/\t?\r?$/, "");
      file = path.startsWith("b/") ? path.slice(2) : null;
    } else if (row.startsWith("@@ ")) {
      header = false;
      const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
      const count = Number(hunk[2] ?? 1);
      if (!file || !count) continue;
      const lines = files.get(file) ?? new Set();
      files.set(file, lines);
      for (let i = 0; i < count; i++) lines.add(Number(hunk[1]) + i);
    }
  }
  return files;
}

/** The commit the branch left `base` at. */
export function mergeBase(root, base) {
  try {
    return execFileSync("git", ["merge-base", base, "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    throw new Error(`no merge base of ${base} and HEAD: fetch it (git fetch origin; in CI: checkout with fetch-depth: 0) or name another with --base`);
  }
}

const DIFF = ["diff", "-U0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];

/** What differs from the commit `since` in the working tree, uncommitted and untracked files
 * included: { file => Set of line numbers, or null for every line of a new, untracked file }. In
 * the frontend, lines that differ only in their formatting do not count (see unformatted); that
 * needs its npm packages, so the check of the backend (`side`) leaves those files as git sees them,
 * which it does not judge. */
export async function changedLines(root, since, side = "frontend") {
  const git = (...args) =>
    execFileSync("git", ["-c", "core.quotepath=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const changed = parseDiff(git(...DIFF, "--find-renames", since, "--"));
  if (side === "frontend") await unformatted(root, since, changed, git);
  for (const file of git("ls-files", "--others", "--exclude-standard", "-z").split("\0")) {
    if (file) changed.set(file, null);
  }
  return changed;
}

/** For every measured file of the frontend that existed at `since`: compares it with its old
 * version as Prettier writes it today, not as it was. So reformatted lines are no changes, and
 * whatever differs from that is one; nothing but the formatter itself decides what is formatting. */
async function unformatted(root, since, changed, git) {
  // Status and path(s), NUL-separated: "M", file; or "R087", old file, new file.
  const fields = git("diff", "--name-status", "--find-renames", "-z", since, "--").split("\0");
  let format;
  for (let i = 0; i + 1 < fields.length; ) {
    const status = fields[i++][0];
    const old = fields[i++];
    const file = status === "R" || status === "C" ? fields[i++] : old;
    if (!changed.has(file) || status === "A" || !SIDES.frontend.measures(file)) continue;
    format ??= formatter(root);
    let base;
    try {
      base = await format(file, git("show", `${since}:${old}`));
    } catch (e) {
      if (e.name !== "SyntaxError") throw e;
      continue; // an old version Prettier cannot read: every line that differs from it counts
    }
    const lines = newLines(base, readFileSync(join(root, file), "utf8"));
    if (lines.size) changed.set(file, lines);
    else changed.delete(file);
  }
}

/** Prettier as `npm run format` runs it: the frontend's version, plugins and settings. */
function formatter(root) {
  const require = createRequire(new URL("../frontend/package.json", import.meta.url));
  const prettier = require("prettier");
  return async (file, text) => {
    const filepath = join(root, file);
    const config = await prettier.resolveConfig(filepath, { useCache: false, editorconfig: true });
    if (!config) throw new Error(`no Prettier settings for ${file} (frontend/.prettierrc.json)`);
    const plugins = (config.plugins ?? []).map((plugin) => require.resolve(plugin));
    return prettier.format(text, { ...config, plugins, filepath });
  };
}

/** The numbers of the lines of `text` that are not in `before`, as git sees it. */
function newLines(before, text) {
  const dir = mkdtempSync(join(tmpdir(), "audium-format-"));
  try {
    writeFileSync(join(dir, "before"), before.replaceAll("\r\n", "\n"));
    writeFileSync(join(dir, "after"), text.replaceAll("\r\n", "\n"));
    const res = spawnSync("git", ["-c", "core.autocrlf=false", ...DIFF, "--no-index", "--text", "before", "after"], {
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    // 0: the same, 1: different.
    if (res.status !== 0 && res.status !== 1) throw new Error(`git diff --no-index failed: ${res.error?.message ?? res.stderr}`);
    return parseDiff(res.stdout).get("after") ?? new Set();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The changed lines of one side against its report. Lines that cannot be run (comments, blank
 * lines, CSS, the second line of a statement) are not in the report and do not count. A changed
 * file that the report does not know at all is `unmeasured`: that fails, it must not slip through. */
export function evaluate(side, changed, report) {
  const result = { files: [], unmeasured: [], covered: 0, total: 0 };
  for (const [file, lines] of [...changed].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!SIDES[side].measures(file)) continue;
    const measured = report.get(file);
    if (!measured) {
      result.unmeasured.push(file);
      continue;
    }
    const counted = [...measured.keys()].filter((line) => !lines || lines.has(line)).sort((a, b) => a - b);
    if (!counted.length) continue;
    const missed = counted.filter((line) => !measured.get(line));
    result.files.push({ file, total: counted.length, covered: counted.length - missed.length, missed });
    result.total += counted.length;
    result.covered += counted.length - missed.length;
  }
  return result;
}

export function passes({ covered, total, unmeasured }) {
  // In whole numbers: 4 of 5 lines are 80 %, without rounding.
  return !unmeasured.length && covered * 100 >= total * THRESHOLD;
}

/** 3,4,5,9 as "3-5, 9". */
export function ranges(lines) {
  const out = [];
  for (const line of lines) {
    const last = out.at(-1);
    if (last && line === last[1] + 1) last[1] = line;
    else out.push([line, line]);
  }
  return out.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(", ");
}

export function summary(side, result) {
  const rows = result.unmeasured.map((file) => `  ${file}: not in the coverage report`);
  if (!result.total) return [...rows, `${side}: no changed lines of product code to cover`].join("\n");
  for (const f of result.files) {
    rows.push(`  ${f.file}: ${f.covered}/${f.total}${f.missed.length ? `, not run: ${ranges(f.missed)}` : ""}`);
  }
  // Rounded down, so that a failed 79.96 % does not read as 80.0 %.
  const percent = (Math.floor((result.covered * 1000) / result.total) / 10).toFixed(1);
  rows.push(`${side}: ${result.covered} of ${result.total} changed lines covered (${percent} %, at least ${THRESHOLD} %)`);
  return rows.join("\n");
}

/** Checks the lcov report `file` of one side against what changed since the commit `since`; prints
 * the result and throws if it is not enough. */
export async function checkCoverage({ side, file, root, since, log = console.log }) {
  const report = parseLcov(readFileSync(file, "utf8"), SIDES[side].prefix);
  const { canary } = SIDES[side];
  if (canary && !report.get(canary)?.size && readable(join(root, canary))) {
    throw new Error(`the coverage report has no lines for ${canary}: files no test imports are not measured`);
  }
  const result = evaluate(side, await changedLines(root, since, side), report);
  log(summary(side, result));
  if (!passes(result)) throw new Error(`diff coverage of the ${side} is below ${THRESHOLD} % (the files and lines are above)`);
  return result;
}

function readable(file) {
  try {
    readFileSync(file);
    return true;
  } catch {
    return false;
  }
}
