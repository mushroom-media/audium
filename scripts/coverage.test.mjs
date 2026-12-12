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

test("changed since the merge base: committed, uncommitted and untracked, not what main did meanwhile", async (t) => {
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

  const lines = await changedLines(root, mergeBase(root, "main"));
  assert.deepEqual([...lines.keys()].sort(), ["backend/audium/a.py", "backend/audium/new dir/ü.py"]);
  assert.deepEqual([...lines.get("backend/audium/a.py")], [2, 3]);
  assert.equal(lines.get("backend/audium/new dir/ü.py"), null);
});

test("on the base itself (a push to main, a tag) nothing has changed", async (t) => {
  const { root } = repository(t);
  assert.equal((await changedLines(root, mergeBase(root, "main"))).size, 0);
});

test("without the base the check fails and says what to do", (t) => {
  const { root } = repository(t);
  assert.throws(() => mergeBase(root, "origin/nowhere"), /fetch-depth: 0/);
});

test("the check throws below the threshold and passes above it", async (t) => {
  const { root, write } = repository(t);
  write("backend/audium/a.py", "a = 10\nb = 20\n");
  const file = join(root, "lcov.info");
  const run = async (lines) => {
    writeFileSync(file, record("audium/a.py", lines));
    const printed = [];
    await checkCoverage({ side: "backend", file, root, since: "HEAD", log: (s) => printed.push(s) });
    return printed.join("\n");
  };
  await assert.rejects(run({ 1: 1, 2: 0 }), /below 80 %/);
  assert.match(await run({ 1: 1, 2: 1 }), /2 of 2 changed lines covered \(100\.0 %/);
});

test("a report that lost the files no test imports is refused", async (t) => {
  const { root, write } = repository(t);
  write("frontend/src/App.svelte", "<p></p>\n");
  const file = join(root, "lcov.info");
  writeFileSync(file, record("src/App.svelte", {}));
  await assert.rejects(checkCoverage({ side: "frontend", file, root, since: "HEAD", log: () => {} }), /no lines for frontend\/src\/App\.svelte/);
});

// ---- formatting ----

const OLD = `export function sum(a: number, b: number) { return a+b }
export const names = ['a','b']
export function never() {
    return 'no test runs this'
}
`;
const FORMATTED = `export function sum(a: number, b: number) {
  return a + b;
}
export const names = ["a", "b"];
export function never() {
  return "no test runs this";
}
`;
const FILE = "frontend/src/lib/a.ts";

/** The repository with an unformatted file on main and the frontend's Prettier settings. */
function unformattedRepository(t) {
  const repo = repository(t);
  repo.write("frontend/.prettierrc.json", readFileSync(new URL("../frontend/.prettierrc.json", import.meta.url), "utf8"));
  repo.write(FILE, OLD);
  repo.git("add", ".");
  repo.git("commit", "-m", "unformatted");
  return repo;
}

/** The check of the frontend with `run` as the lines the tests run and `missed` as those they do not. */
async function checkFrontend(root, run, missed) {
  const file = join(root, "lcov.info");
  const hits = Object.fromEntries([...run.map((line) => [line, 1]), ...missed.map((line) => [line, 0])]);
  writeFileSync(file, record("src/lib/a.ts", hits));
  return checkCoverage({ side: "frontend", file, root, since: "HEAD", log: () => {} });
}

test("lines that were only reformatted do not count, tested or not", async (t) => {
  const { root, write } = unformattedRepository(t);
  write(FILE, FORMATTED);
  assert.deepEqual([...(await changedLines(root, "HEAD")).keys()].filter((f) => f === FILE), []);
  const result = await checkFrontend(root, [], [2, 4, 6]);
  assert.equal(result.total, 0);
});

test("a real change inside a reformatted file counts, and fails untested", async (t) => {
  const { root, git, write } = unformattedRepository(t);
  write(FILE, FORMATTED.replace('"no test runs this"', '"changed"'));
  assert.deepEqual([...(await changedLines(root, "HEAD")).get(FILE)], [6]);
  await assert.rejects(checkFrontend(root, [2, 4], [6]), /below 80 %/);
  assert.equal((await checkFrontend(root, [2, 4, 6], [])).total, 1);
  // Committed, the same; so is a new function among the reformatted lines.
  write(FILE, `${FORMATTED}export function added() {\n  return 1;\n}\n`);
  git("commit", "-am", "reformat and add");
  assert.deepEqual([...(await changedLines(root, "HEAD~1")).get(FILE)], [8, 9, 10]);
});

test("a change that looks like formatting but changes the code counts", async (t) => {
  const { root, write } = unformattedRepository(t);
  // Inside a text, spaces and quotes are not formatting.
  write(FILE, FORMATTED.replace('"a", "b"', '"a ", "b"'));
  assert.deepEqual([...(await changedLines(root, "HEAD")).get(FILE)], [4]);
});

test("a renamed and reformatted file is compared with its old self", async (t) => {
  const { root, git, write } = unformattedRepository(t);
  const long = Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};\n`).join("");
  write("frontend/src/lib/old.ts", long);
  git("add", ".");
  git("commit", "-m", "long");
  git("mv", "frontend/src/lib/old.ts", "frontend/src/lib/new.ts");
  write("frontend/src/lib/new.ts", long.replace("v7 = 7;", "v7 = 70;"));
  assert.deepEqual([...(await changedLines(root, "HEAD")).get("frontend/src/lib/new.ts")], [8]);
});

test("components are compared the same way", async (t) => {
  const { root, git, write } = unformattedRepository(t);
  const file = "frontend/src/lib/B.svelte";
  write(file, "<script lang='ts'>\n    let open = false\n    const toggle = () => { open = !open }\n</script>\n<button onclick={toggle}   >x</button>\n");
  git("add", ".");
  git("commit", "-m", "component");
  const formatted = '<script lang="ts">\n  let open = false;\n  const toggle = () => {\n    open = !open;\n  };\n</script>\n<button onclick={toggle}>x</button>\n';
  write(file, formatted);
  assert.ok(!(await changedLines(root, "HEAD")).has(file));
  write(file, formatted.replace("open = !open;", "open = true;"));
  assert.deepEqual([...(await changedLines(root, "HEAD")).get(file)], [4]);
});

test("the backend is not reformatted by this: every line that differs counts", async (t) => {
  const { root, write } = repository(t);
  write("backend/audium/a.py", "a  = 1\nb = 2\n");
  assert.deepEqual([...(await changedLines(root, "HEAD")).get("backend/audium/a.py")], [1]);
});

// CI's backend job installs no npm packages: it must not need Prettier for files it does not judge.
test("the check of the backend does not format the frontend", async (t) => {
  const { root, git, write } = repository(t);
  write(FILE, OLD);
  git("add", ".");
  git("commit", "-m", "a frontend file, no Prettier settings: formatting it would fail");
  write(FILE, FORMATTED);
  const file = join(root, "lcov.info");
  writeFileSync(file, record("audium/a.py", { 1: 1 }));
  const result = await checkCoverage({ side: "backend", file, root, since: "HEAD", log: () => {} });
  assert.equal(result.total, 0);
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
