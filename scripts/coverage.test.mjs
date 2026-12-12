// Tests of scripts/coverage.mjs: node --test "scripts/*.test.mjs"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { changedLines, checkCoverage, evaluate, mergeBase, parseDiff, parseLcov, passes, ranges, SIDES, summary, THRESHOLD } from "./coverage.mjs";

/** An lcov record: { line: hits }. */
const record = (file, lines) => `TN:\nSF:${file}\n${Object.entries(lines).map(([l, h]) => `DA:${l},${h}\n`).join("")}end_of_record\n`;
const report = (side, files) => parseLcov(Object.entries(files).map(([f, l]) => record(f, l)).join(""), SIDES[side].prefix);
const changed = (files) => new Map(Object.entries(files).map(([f, l]) => [f, l && new Set(l)]));

test("the threshold of the project rule", () => {
  assert.equal(THRESHOLD, 80);
});

test("lcov: paths become paths of the repository, also written on Windows", () => {
  const files = parseLcov("SF:src\\lib\\a.ts\r\nDA:1,0\r\nDA:2,3\r\nend_of_record\r\nSF:public/sw.js\r\nend_of_record\r\n", "frontend/");
  assert.deepEqual([...files.keys()], ["frontend/src/lib/a.ts", "frontend/public/sw.js"]);
  assert.deepEqual([...files.get("frontend/src/lib/a.ts")], [[1, 0], [2, 3]]);
  assert.equal(files.get("frontend/public/sw.js").size, 0);
});

test("diff: added and changed lines only, not removed ones or deleted files", () => {
  const diff = `diff --git a/x.py b/x.py
index 1..2 100644
--- a/x.py
+++ b/x.py
@@ -1 +1 @@
-old
+new
@@ -5,0 +6,2 @@ def f():
+a
+++ not a header
@@ -9,3 +10,0 @@
-gone
-gone
-gone
diff --git a/a b.py b/a b.py
--- a/a b.py\t
+++ b/a b.py\t
@@ -0,0 +1 @@
+x
diff --git a/dead.py b/dead.py
deleted file mode 100644
--- a/dead.py
+++ /dev/null
@@ -1,2 +0,0 @@
-x
-y
`;
  const lines = parseDiff(diff);
  assert.deepEqual([...lines.keys()], ["x.py", "a b.py"]);
  assert.deepEqual([...lines.get("x.py")], [1, 6, 7]);
  assert.deepEqual([...lines.get("a b.py")], [1]);
});

test("only product code of the side is judged", () => {
  const { backend, frontend } = SIDES;
  assert.ok(backend.measures("backend/audium/db/migrations/versions/0001_initial_schema.py"));
  assert.ok(!backend.measures("backend/tests/test_auth.py"));
  assert.ok(!backend.measures("backend/perf/test_api_perf.py"));
  for (const file of ["src/App.svelte", "src/lib/api.ts", "src/lib/player.svelte.ts", "public/sw.js"]) {
    assert.ok(frontend.measures(`frontend/${file}`), file);
  }
  for (const file of ["src/lib/api.test.ts", "src/vite-env.d.ts", "src/app.css", "e2e/ui.ts", "vite.config.ts"]) {
    assert.ok(!frontend.measures(`frontend/${file}`), file);
  }
});

test("lines that cannot be run do not count, lines not changed neither", () => {
  const result = evaluate(
    "backend",
    changed({ "backend/audium/a.py": [1, 2, 3, 99], "backend/tests/test_a.py": [1], "docs/development.md": [1] }),
    report("backend", { "audium/a.py": { 1: 1, 2: 0, 4: 0 } }),
  );
  assert.deepEqual(result.files, [{ file: "backend/audium/a.py", total: 2, covered: 1, missed: [2] }]);
  assert.equal(result.total, 2);
  assert.equal(passes(result), false);
});

test("80 % passes, less does not; the sum over the files counts", () => {
  const of = (hits) =>
    evaluate("backend", changed({ "backend/audium/a.py": null }), report("backend", { "audium/a.py": Object.fromEntries(hits.map((h, i) => [i + 1, h])) }));
  assert.equal(passes(of([1, 1, 1, 1, 0])), true);
  assert.equal(passes(of([1, 1, 1, 0, 0])), false);
  assert.equal(passes(of([])), true);
  const two = evaluate(
    "backend",
    changed({ "backend/audium/a.py": null, "backend/audium/b.py": null }),
    report("backend", { "audium/a.py": { 1: 1, 2: 1, 3: 1, 4: 1 }, "audium/b.py": { 1: 0 } }),
  );
  assert.equal(passes(two), true);
});

test("a new file no test imports is not covered", () => {
  const result = evaluate("frontend", changed({ "frontend/src/lib/new.ts": null }), report("frontend", { "src/lib/new.ts": { 1: 0, 2: 0 } }));
  assert.equal(passes(result), false);
  assert.match(summary("frontend", result), /new\.ts: 0\/2, not run: 1-2\nfrontend: 0 of 2 changed lines covered \(0\.0 %/);
});

test("a changed file the report does not know fails", () => {
  const result = evaluate("frontend", changed({ "frontend/src/lib/lost.ts": [1] }), new Map());
  assert.equal(passes(result), false);
  assert.match(summary("frontend", result), /lost\.ts: not in the coverage report/);
});

test("nothing changed passes and says so", () => {
  const result = evaluate("backend", new Map(), new Map());
  assert.equal(passes(result), true);
  assert.equal(summary("backend", result), "backend: no changed lines of product code to cover");
});

test("a share just below the threshold does not read as the threshold", () => {
  assert.match(summary("backend", { files: [], unmeasured: [], covered: 7999, total: 10000 }), /\(79\.9 %/);
});

test("line ranges", () => {
  assert.equal(ranges([3, 4, 5, 9, 11, 12]), "3-5, 9, 11-12");
  assert.equal(ranges([]), "");
});

/** A repository on a branch off main, with a commit of its own. */
function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "audium-cov-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: root, stdio: "pipe" });
  const write = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  git("init", "-b", "main");
  write("backend/audium/a.py", "a = 1\nb = 2\n");
  write("backend/audium/moved.py", "c = 3\nd = 4\ne = 5\n");
  git("add", ".");
  git("commit", "-m", "start");
  return { root, git, write };
}

test("changed since the merge base: committed, uncommitted and untracked, not what main did meanwhile", (t) => {
  const { root, git, write } = repository(t);
  git("switch", "-c", "feature");
  write("backend/audium/a.py", "a = 1\nb = 20\n");
  renameSync(join(root, "backend/audium/moved.py"), join(root, "backend/audium/renamed.py"));
  git("add", "-A");
  git("commit", "-m", "change and rename");
  git("switch", "main");
  write("backend/audium/main_only.py", "x = 1\n");
  git("add", ".");
  git("commit", "-m", "main goes on");
  git("switch", "feature");
  write("backend/audium/a.py", "a = 1\nb = 20\nc = 30\n"); // not committed
  write("backend/audium/new dir/ü.py", "y = 1\n"); // not even added

  const lines = changedLines(root, mergeBase(root, "main"));
  assert.deepEqual([...lines.keys()].sort(), ["backend/audium/a.py", "backend/audium/new dir/ü.py"]);
  assert.deepEqual([...lines.get("backend/audium/a.py")], [2, 3]);
  assert.equal(lines.get("backend/audium/new dir/ü.py"), null);
});

test("on the base itself (a push to main, a tag) nothing has changed", (t) => {
  const { root } = repository(t);
  assert.equal(changedLines(root, mergeBase(root, "main")).size, 0);
});

test("without the base the check fails and says what to do", (t) => {
  const { root } = repository(t);
  assert.throws(() => mergeBase(root, "origin/nowhere"), /fetch-depth: 0/);
});

test("the check throws below the threshold and passes above it", (t) => {
  const { root, write } = repository(t);
  write("backend/audium/a.py", "a = 10\nb = 20\n");
  const file = join(root, "lcov.info");
  const run = (lines) => {
    writeFileSync(file, record("audium/a.py", lines));
    const printed = [];
    checkCoverage({ side: "backend", file, root, since: "HEAD", log: (s) => printed.push(s) });
    return printed.join("\n");
  };
  assert.throws(() => run({ 1: 1, 2: 0 }), /below 80 %/);
  assert.match(run({ 1: 1, 2: 1 }), /2 of 2 changed lines covered \(100\.0 %/);
});

test("a report that lost the files no test imports is refused", (t) => {
  const { root, write } = repository(t);
  write("frontend/src/App.svelte", "<p></p>\n");
  const file = join(root, "lcov.info");
  writeFileSync(file, record("src/App.svelte", {}));
  assert.throws(() => checkCoverage({ side: "frontend", file, root, since: "HEAD", log: () => {} }), /no lines for frontend\/src\/App\.svelte/);
});

// The scripts and the tools' own settings have to agree on what is measured.
test("the settings of the coverage tools", () => {
  const vite = readFileSync(new URL("../frontend/vite.config.ts", import.meta.url), "utf8");
  assert.ok(vite.includes('include: ["src/**/*.{ts,js,svelte}", "public/sw.js"]'));
  assert.ok(vite.includes('exclude: ["src/**/*.test.{ts,js}", "src/**/*.d.ts"]'));
  const pyproject = readFileSync(new URL("../backend/pyproject.toml", import.meta.url), "utf8");
  assert.match(pyproject, /\[tool\.coverage\.run\]\nsource = \["audium"\]/);
  assert.ok(!/^\s*omit\s*=/m.test(pyproject), "no file of the backend is left out");
});
