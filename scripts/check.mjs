#!/usr/bin/env node
// Every check of CI (.github/workflows/ci.yml) in one command; CI runs this script too, so what
// passes here passes there. Needs Docker and Node; works in Git Bash, PowerShell and on Linux.
// backend and frontend also fail if the tests run less than 80 % of the changed lines
// (scripts/coverage.mjs).
//
//   node scripts/check.mjs                    everything: backend, frontend, quality gate
//   node scripts/check.mjs backend frontend   only these stages
//   node scripts/check.mjs quality --repeat 10
//                                             after the gate, the browser tests that are new or
//                                             changed since origin/main 10 times each (no
//                                             retries: every failed run counts)
//   node scripts/check.mjs quality --repeat 10 -- ui.e2e.ts -g phone
//                                             the same for the named tests (Playwright arguments)
//   --base <ref>    what "changed" is compared with (default origin/main; in the CI of a pull
//                   request its base branch)
//   --image <tag>   an existing image of the Dockerfile's dev stage, used as it is (CI)
//
// Each run has containers, a volume and an image tag of its own, and audium listens on a free
// port of 127.0.0.1: a running audium, or a second check, is not touched. All of them are removed
// at the end, also after a failure or Ctrl+C (the build cache stays). What a killed process left
// behind: docker ps -a --filter label=audium.check, docker volume ls --filter label=audium.check
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkCoverage, mergeBase } from "./coverage.mjs";

export const STAGES = ["backend", "frontend", "quality"];
/** The size of the synthetic library the baselines were made with (docs/quality.md). */
export const TRACKS = 100000;
const LABEL = "audium.check";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND = join(ROOT, "frontend");
const BACKEND = join(ROOT, "backend");

export class UsageError extends Error {}

export function parseArgs(argv, env = process.env) {
  // GITHUB_BASE_REF is set for pull requests only.
  const base = env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : "origin/main";
  const options = { stages: [], repeat: 0, base, image: "", playwright: [], help: false };
  const value = (i) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith("-")) throw new UsageError(`${argv[i]} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      options.playwright = argv.slice(i + 1);
      break;
    }
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "--repeat") {
      options.repeat = Number(value(i++));
      if (!Number.isInteger(options.repeat) || options.repeat < 1) throw new UsageError("--repeat needs a whole number from 1");
    } else if (arg === "--base") options.base = value(i++);
    else if (arg === "--image") options.image = value(i++);
    else if (STAGES.includes(arg)) options.stages.push(arg);
    else throw new UsageError(`unknown argument: ${arg}`);
  }
  // In CI's order, each once.
  options.stages = options.stages.length ? STAGES.filter((s) => options.stages.includes(s)) : [...STAGES];
  if (options.repeat && !options.stages.includes("quality")) throw new UsageError("--repeat runs browser tests: it needs the quality stage");
  if (options.playwright.length && !options.repeat) throw new UsageError("arguments after -- go to the repeated tests: add --repeat");
  return options;
}

/** Arguments of `playwright test` for the repeated run: the named tests, else the new and changed
 * ones since `since` (a commit; uncommitted and untracked files count too). */
export function repeatArgs({ repeat, playwright }, since) {
  const tests = playwright.length ? playwright : [`--only-changed=${since}`, "--pass-with-no-tests"];
  // --retries=0: a test that passes only the second time is exactly what this looks for.
  return ["test", ...tests, `--repeat-each=${repeat}`, "--retries=0"];
}

/** The host port from `docker port`, e.g. "127.0.0.1:49153". */
export function parsePort(output) {
  const port = /:(\d+)\s*$/.exec(output.trim().split(/\r?\n/)[0])?.[1];
  if (!port) throw new Error(`no port in the output of docker port: ${JSON.stringify(output)}`);
  return Number(port);
}

export function names(id) {
  return { volume: `audium-check-${id}`, server: `audium-check-${id}-server`, job: `audium-check-${id}-job`, image: `audium-check:${id}` };
}

/** A command in the dev image on a copy of the source: `from` maps folders of the host to folders in
 * the container. Not mounted in place: through Docker Desktop, reading a Windows drive is so slow
 * that the backend tests took many times as long (and time budgets would measure the mount), and
 * nothing is written into the checkout. Returns the mounts and the command for `docker run`. */
export function onCopy(from, command) {
  const mounts = [];
  const copies = [];
  from.forEach(([host, target], i) => {
    mounts.push("-v", `${host}:/host/${i}:ro`);
    copies.push(`mkdir -p ${target} && cp -r /host/${i}/. ${target}`);
  });
  // "$@" is the command, so that nothing in it has to be quoted for the shell.
  return { mounts, command: ["sh", "-c", `${copies.join(" && ")} && exec "$@"`, "sh", ...command] };
}

/** What the run creates, to remove it again: each `add` with the command that undoes it, undone
 * in reverse order. `run` executes a docker command and returns whether it worked. */
export function createCleanup(run) {
  const todo = new Map();
  return {
    add(args) {
      todo.set(args.join(" "), args);
    },
    /** Removes what `args` stands for now (and forgets it). */
    now(args) {
      todo.delete(args.join(" "));
      return run(args);
    },
    /** Everything left; returns the commands that did not work. */
    all() {
      const failed = [];
      for (const [key, args] of [...todo].reverse()) {
        todo.delete(key);
        if (!run(args)) failed.push(`docker ${key}`);
      }
      return failed;
    },
  };
}

/** Runs each stage, also after another one failed (CI's jobs do not stop each other either). */
export async function runStages(stages, run, clock = Date.now) {
  const results = [];
  for (const name of stages) {
    const started = clock();
    let error = null;
    try {
      await run(name);
    } catch (e) {
      error = e.message;
    }
    results.push({ name, ms: clock() - started, error });
  }
  return results;
}

export function duration(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

// ---- running ----

let child = null;
let interrupted = false;

/** Runs a command, its output shown; fails if it fails. `capture` returns stdout instead. */
function exec(cmd, args, { cwd = ROOT, env = process.env, capture = false, shell = false } = {}) {
  if (interrupted) return Promise.reject(new Error("interrupted"));
  const line = [cmd, ...args].join(" ");
  return new Promise((resolve, reject) => {
    const stdio = capture ? ["ignore", "pipe", "inherit"] : ["ignore", "inherit", "inherit"];
    child = shell ? spawn(line, { cwd, env, stdio, shell }) : spawn(cmd, args, { cwd, env, stdio });
    let out = "";
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", (e) => reject(new Error(`${line}: ${e.message}`)));
    child.on("close", (code, signal) => {
      child = null;
      if (code === 0) resolve(out);
      else reject(new Error(`failed (${signal ?? `exit ${code}`}): ${line}`));
    });
  });
}

const docker = (args, opts) => exec("docker", args, opts);
const dockerQuiet = (args) => spawnSync("docker", args, { stdio: "ignore" }).status === 0;
const windows = process.platform === "win32";
/** npm and npx are .cmd files on Windows, which only a shell runs (the arguments here are fixed). */
const npm = (args, opts) => exec("npm", args, { cwd: FRONTEND, shell: windows, ...opts });
/** Playwright without npx, so that arguments with spaces (-g "...") arrive as they are. */
const playwright = (args, opts) => exec(process.execPath, [join(FRONTEND, "node_modules/@playwright/test/cli.js"), ...args], { cwd: FRONTEND, ...opts });

function step(title) {
  // Folded sections in the log of GitHub Actions.
  if (process.env.GITHUB_ACTIONS) console.log(`::endgroup::\n::group::${title}`);
  else console.log(`\n=== ${title}`);
}

const once = (fn) => {
  let result;
  return () => (result ??= fn());
};

async function waitForHealth(url, name) {
  const end = Date.now() + 120_000;
  while (Date.now() < end && !interrupted) {
    const res = await fetch(`${url}/api/health`).catch(() => null);
    if (res?.ok) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await docker(["logs", "--tail", "100", name]).catch(() => {});
  throw new Error("audium did not become healthy (its log is above)");
}

function checks(options, cleanup) {
  const n = names(`${process.pid}-${Date.now().toString(36)}`);
  const image = options.image || n.image;
  const source = [BACKEND, "/src/backend"];

  const buildImage = once(async () => {
    if (options.image) return;
    step("Image (dev stage)");
    cleanup.add(["image", "rm", "-f", image]);
    await docker(["build", "--load", "--target", "dev", "--label", LABEL, "-t", image, "."]);
  });
  // Asked for before the tests, which take minutes: without a base they could not be judged.
  const since = once(() => mergeBase(ROOT, options.base));
  const coverage = (side, file) => {
    step(`${side === "backend" ? "Backend" : "Frontend"}: coverage of the lines changed since ${options.base}`);
    return checkCoverage({ side, file, root: ROOT, since: since() });
  };
  const install = once(async () => {
    step("Frontend: npm ci");
    await npm(["ci", "--no-audit", "--no-fund"]);
  });
  const build = once(async () => {
    await install();
    step("Frontend: build");
    await npm(["run", "build"]);
  });

  /** A command in a container of the dev image that is removed afterwards. */
  async function container(args, command) {
    const remove = ["rm", "-f", n.job];
    cleanup.add(remove);
    const copy = onCopy([source], command);
    await docker(["run", "--rm", "--name", n.job, "--label", LABEL, ...args, ...copy.mounts, image, ...copy.command]);
  }

  const stages = {
    async backend() {
      since();
      await buildImage();
      step("Backend: lint and format");
      await container([], ["sh", "-c", "ruff check . && ruff format --check ."]);
      step("Backend: tests");
      // The report leaves the container through a folder of its own.
      const out = mkdtempSync(join(tmpdir(), "audium-coverage-"));
      try {
        // erase: the copy of the source may hold data of an earlier run by hand, which must not count.
        const measure = "coverage erase && coverage run -m pytest -q && coverage combine -q && coverage lcov -q -o /coverage/lcov.info";
        await container(["-v", `${out}:/coverage`], ["sh", "-c", measure]);
        await coverage("backend", join(out, "lcov.info"));
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    },

    async frontend() {
      since();
      await install();
      step("Frontend: lint and format");
      await npm(["run", "lint"]);
      await npm(["run", "format:check"]);
      step("Frontend: type check");
      await npm(["run", "check"]);
      // Server, web UI and app carry one version (scripts/version.mjs); a v* tag must match it.
      step("Versions");
      await exec(process.execPath, ["--test", "scripts/*.test.mjs"]);
      await exec(process.execPath, ["scripts/version.mjs", "check", process.env.TAG ?? ""]);
      step("Frontend: tests");
      const report = join(FRONTEND, "coverage", "lcov.info");
      rmSync(report, { force: true }); // never judge the report of an earlier run
      await npm(["test", "--", "--coverage"]);
      await build();
      await coverage("frontend", report);
    },

    async quality() {
      await buildImage();
      // Before the slow part: without a base, the repeated run at the end could not start.
      const changedSince = options.repeat && !options.playwright.length ? since() : "";
      try {
        step(`Quality gate: synthetic library (${TRACKS} tracks)`);
        cleanup.add(["volume", "rm", "-f", n.volume]);
        await docker(["volume", "create", "--label", LABEL, n.volume], { capture: true });
        await container(
          ["-v", `${n.volume}:/data`, "-e", "AUDIUM_DATA_DIR=/data"],
          ["python", "-m", "audium", "gen-testlib", "--mode", "db", "--tracks", String(TRACKS), "--heavy"],
        );
        step("Quality gate: API (timings and SQL statements)");
        await container(["-v", `${n.volume}:/perf`], ["pytest", "perf", "-q"]);

        await build();
        // The welcome assistant is only in the apps: its checks (e2e/welcome.e2e.ts) open the app build.
        step("Quality gate: app build (for the welcome assistant)");
        await npm(["run", "build:app"]);
        step("Quality gate: website and browser");
        await exec(process.execPath, ["website/build.mjs"], { env: { ...process.env, SKIP_DOWNLOADS: "1" } });
        // --with-deps installs system packages (sudo): only on CI's fresh Linux machine.
        const deps = process.env.CI && process.platform === "linux" ? ["--with-deps"] : [];
        await playwright(["install", ...deps, "chromium"]);

        step("Quality gate: start audium");
        cleanup.add(["rm", "-f", n.server]);
        const serve = onCopy([source, [join(FRONTEND, "dist"), "/web"]], ["python", "-m", "audium", "serve"]);
        await docker(
          [
            "run", "-d", "--name", n.server, "--label", LABEL, "-p", "127.0.0.1::8080",
            "-v", `${n.volume}:/data`, ...serve.mounts,
            "-e", "AUDIUM_DATA_DIR=/data", "-e", "AUDIUM_WEB_DIR=/web",
            "-e", "AUDIUM_ANALYSIS_ENABLED=false", "-e", "AUDIUM_SCAN_INTERVAL_MINUTES=0",
            image, ...serve.command,
          ],
          { capture: true },
        );
        const url = `http://127.0.0.1:${parsePort(await docker(["port", n.server, "8080/tcp"], { capture: true }))}`;
        await waitForHealth(url, n.server);
        console.log(`audium runs on ${url}`);

        const env = { ...process.env, AUDIUM_E2E_URL: url };
        delete env.AUDIUM_PERF_REPORT; // would switch the time budgets off
        step("Quality gate: browser checks");
        await playwright(["test"], { env });
        step("Quality gate: compare with the baseline");
        await exec(process.execPath, ["e2e/gate.mjs"], { cwd: FRONTEND });
        if (options.repeat) {
          step(`Browser tests, ${options.repeat} times each: ${options.playwright.join(" ") || `new or changed since ${options.base}`}`);
          await playwright(repeatArgs(options, changedSince), { env });
        }
      } finally {
        // The server first: the volume is in use as long as it exists.
        cleanup.now(["rm", "-f", n.job]);
        cleanup.now(["rm", "-f", n.server]);
        cleanup.now(["volume", "rm", "-f", n.volume]);
      }
    },
  };
  return (name) => stages[name]();
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(`${e.message}\nUsage: node scripts/check.mjs [${STAGES.join("] [")}] [--repeat N] [--base ref] [--image tag] [-- playwright args]`);
    return 2;
  }
  if (options.help) {
    console.log(`Usage: node scripts/check.mjs [${STAGES.join("] [")}] [--repeat N] [--base ref] [--image tag] [-- playwright args]\nSee the head of scripts/check.mjs and docs/development.md.`);
    return 0;
  }
  if (options.stages.some((s) => s !== "frontend") && !dockerQuiet(["version"])) {
    console.error("Docker does not answer. Start Docker (Docker Desktop on Windows/macOS), then try again.");
    return 1;
  }

  const cleanup = createCleanup(dockerQuiet);
  const stop = () => {
    if (interrupted) return;
    interrupted = true;
    console.error("\ninterrupted: removing what this run created");
    child?.kill();
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(signal, stop);

  let results;
  let leftovers;
  const started = Date.now();
  try {
    results = await runStages(options.stages, checks(options, cleanup));
  } finally {
    if (process.env.GITHUB_ACTIONS) console.log("::endgroup::");
    leftovers = cleanup.all();
  }

  console.log("\nResult:");
  for (const r of results) console.log(`  ${r.error ? "FAIL" : "ok  "}  ${r.name.padEnd(8)}  ${duration(r.ms)}${r.error ? `  ${r.error}` : ""}`);
  console.log(`  total ${duration(Date.now() - started)}`);
  if (leftovers.length) console.error(`Could not remove (do it by hand):\n  ${leftovers.join("\n  ")}`);
  if (interrupted) return 130;
  return results.some((r) => r.error) || leftovers.length ? 1 : 0;
}

// Run as a command, not imported by the tests (see scripts/version.mjs).
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
