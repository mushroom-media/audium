// Tests of scripts/check.mjs (without Docker): node --test "scripts/*.test.mjs"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createCleanup, duration, names, onCopy, parseArgs, parsePort, repeatArgs, runStages, STAGES, UsageError } from "./check.mjs";

test("without arguments every stage runs", () => {
  assert.deepEqual(parseArgs([]).stages, STAGES);
  assert.equal(parseArgs([]).repeat, 0);
  assert.equal(parseArgs([], {}).base, "origin/main");
});

test("in the CI of a pull request its base branch is compared with, else what --base names", () => {
  assert.equal(parseArgs([], { GITHUB_BASE_REF: "release-1" }).base, "origin/release-1");
  assert.equal(parseArgs([], { GITHUB_BASE_REF: "" }).base, "origin/main"); // a push
  assert.equal(parseArgs(["--base", "abc"], { GITHUB_BASE_REF: "main" }).base, "abc");
});

test("named stages run once each, in CI's order", () => {
  assert.deepEqual(parseArgs(["quality", "backend", "quality"]).stages, ["backend", "quality"]);
});

test("options and Playwright arguments", () => {
  const options = parseArgs(["quality", "--repeat", "5", "--base", "abc", "--image", "audium:dev", "--", "ui.e2e.ts", "-g", "a phone"]);
  assert.equal(options.repeat, 5);
  assert.equal(options.base, "abc");
  assert.equal(options.image, "audium:dev");
  assert.deepEqual(options.playwright, ["ui.e2e.ts", "-g", "a phone"]);
});

test("wrong arguments are refused", () => {
  for (const argv of [
    ["lint"],
    ["--repeat"],
    ["--repeat", "0"],
    ["--repeat", "two"],
    ["--base", "--repeat"],
    ["backend", "--repeat", "3"],
    ["--", "ui.e2e.ts"],
  ]) {
    assert.throws(() => parseArgs(argv), UsageError, argv.join(" "));
  }
});

test("repeated run: new and changed tests, or the named ones, never with retries", () => {
  assert.deepEqual(repeatArgs({ repeat: 3, playwright: [] }, "1a2b"), [
    "test", "--only-changed=1a2b", "--pass-with-no-tests", "--repeat-each=3", "--retries=0",
  ]);
  assert.deepEqual(repeatArgs({ repeat: 2, playwright: ["ui.e2e.ts"] }, ""), ["test", "ui.e2e.ts", "--repeat-each=2", "--retries=0"]);
});

test("the port docker chose", () => {
  assert.equal(parsePort("127.0.0.1:49153\n"), 49153);
  assert.equal(parsePort("0.0.0.0:32768\r\n[::]:32769\r\n"), 32768);
  assert.throws(() => parsePort(""));
});

test("containers work on a read-only copy of the source", () => {
  const { mounts, command } = onCopy([["C:\\a b\\backend", "/src/backend"], ["/repo/dist", "/web"]], ["pytest", "-q"]);
  assert.deepEqual(mounts, ["-v", "C:\\a b\\backend:/host/0:ro", "-v", "/repo/dist:/host/1:ro"]);
  assert.deepEqual(command, [
    "sh", "-c", 'mkdir -p /src/backend && cp -r /host/0/. /src/backend && mkdir -p /web && cp -r /host/1/. /web && exec "$@"', "sh", "pytest", "-q",
  ]);
});

test("every run has names of its own", () => {
  const [a, b] = [names("1"), names("2")];
  for (const key of Object.keys(a)) assert.notEqual(a[key], b[key], key);
});

test("cleanup removes everything once, newest first, and reports what failed", () => {
  const ran = [];
  const cleanup = createCleanup((args) => {
    ran.push(args.join(" "));
    return args[0] !== "volume";
  });
  cleanup.add(["image", "rm", "i"]);
  cleanup.add(["volume", "rm", "v"]);
  cleanup.add(["rm", "server"]);
  cleanup.add(["rm", "job"]);
  cleanup.add(["rm", "job"]);
  cleanup.now(["rm", "job"]);
  assert.deepEqual(cleanup.all(), ["docker volume rm v"]);
  assert.deepEqual(ran, ["rm job", "rm server", "volume rm v", "image rm i"]);
  assert.deepEqual(cleanup.all(), []);
});

test("a failed stage does not stop the others", async () => {
  let time = 0;
  const results = await runStages(
    ["backend", "frontend"],
    async (name) => {
      time += 1500;
      if (name === "backend") throw new Error("lint");
    },
    () => time,
  );
  assert.deepEqual(results, [
    { name: "backend", ms: 1500, error: "lint" },
    { name: "frontend", ms: 1500, error: null },
  ]);
});

test("durations are readable", () => {
  assert.equal(duration(900), "1 s");
  assert.equal(duration(61_000), "1 min 01 s");
});

test("the command refuses an unknown argument", () => {
  const res = spawnSync(process.execPath, [fileURLToPath(new URL("check.mjs", import.meta.url)), "nope"], { encoding: "utf8" });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /unknown argument: nope/);
});

// The checks live in the script, not in the workflow: each job of ci.yml calls its stage. The job
// names are required checks on main; a renamed one would never report and block every merge.
test("CI calls this script and keeps the names of the required jobs", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  for (const name of ["Backend (lint + tests)", "Frontend (check + tests + build)", "Quality gate (performance + accessibility)", "Image (amd64 + arm64)"]) {
    assert.ok(ci.includes(`name: ${name}\n`), name);
  }
  for (const stage of STAGES) assert.match(ci, new RegExp(`node scripts/check\\.mjs ${stage}\\b`), stage);
});

test("the frontend stage checks lint and formatting with the commands of package.json", () => {
  const script = readFileSync(new URL("check.mjs", import.meta.url), "utf8");
  const { scripts } = JSON.parse(readFileSync(new URL("../frontend/package.json", import.meta.url), "utf8"));
  assert.match(scripts.lint, /^eslint \. --max-warnings 0$/);
  assert.equal(scripts["format:check"], "prettier --check .");
  for (const name of ["lint", "format:check"]) assert.ok(script.includes(`await npm(["run", "${name}"]);`), name);
});

test("CI gives the jobs that measure diff coverage the whole history", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const job of ["backend", "frontend"]) {
    const block = new RegExp(`\n  ${job}:\n[\\s\\S]*?(?=\n  [a-z]+:\n)`).exec(ci)[0];
    assert.match(block, /fetch-depth: 0/, job);
  }
});
