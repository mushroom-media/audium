// The gate: compares the measurements of the browser checks (e2e/.results/metrics/) and the size
// of the build (dist/) with e2e/baseline.json. Exit code 1 if anything got worse.
//   node e2e/gate.mjs            check
//   node e2e/gate.mjs --update   lower the baseline to what improved (never raises it)
//   node e2e/gate.mjs --accept   take the current values as the baseline (a deliberate change:
//                                say why in the commit)
// Times are checked against each step's budget only (the CI machines differ from yours); with
// --timing they are also held to the baseline's (on the machine that wrote it).
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { bundle } from "./bundle.mjs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const METRICS = join(ROOT, "e2e/.results/metrics");
const BASELINE = join(ROOT, "e2e/baseline.json");
const args = new Set(process.argv.slice(2));

/** Allowed growth per value before the gate fails. Requests, covers and DOM size only allow for
 * measurement noise. The bundle at start (what a phone loads first) may grow by 5 %: a normal
 * feature fits, a heavy new library does not. All files together, pages loaded later with
 * `import()` included, may grow by 15 %: a new page has to add code, and it does not slow the
 * start down. (The bytes of the API answers are logged, not gated: they varied most and caught nothing
 * that requests and DOM size miss.) */
const SLACK = { requests: 0, covers: 0, dom_nodes: 0.02, gzip_bytes_start: 0.05, gzip_bytes_all: 0.15 };

const current = {};
if (existsSync(METRICS)) {
  for (const f of readdirSync(METRICS)) {
    const m = JSON.parse(readFileSync(join(METRICS, f), "utf8"));
    current[m.name] = m;
  }
}
const b = bundle(join(ROOT, "dist"));
if (b)
  console.log(
    `bundle (gzip): at start ${b.js_gzip_bytes} B JS, ${b.css_gzip_bytes} B CSS; all files ${b.all_js_gzip_bytes} B JS, ${b.all_css_gzip_bytes} B CSS`,
  );
if (b) current.bundle = { name: "bundle", ...b };

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
const problems = [];
const notes = [];

function worse(name, key, now, before, slack) {
  if (before == null) return;
  const limit = Math.floor(before * (1 + slack));
  if (now > limit) problems.push(`${name}: ${key} ${now} > ${before}${slack ? ` (+${slack * 100}% allowed: ${limit})` : ""}`);
  else if (now < before) notes.push(`${name}: ${key} ${now} < ${before} (better; --update keeps it)`);
}

for (const [name, now] of Object.entries(current)) {
  const before = baseline[name];
  if (!before) {
    notes.push(`${name}: new, not in the baseline yet (--update adds it)`);
    continue;
  }
  if (now.kind === "perf") {
    for (const key of ["requests", "covers", "dom_nodes"]) worse(name, key, now[key], before[key], SLACK[key]);
    if (now.ms > now.budget_ms) problems.push(`${name}: ${now.ms} ms over the budget of ${now.budget_ms} ms`);
    if (args.has("--timing") && before.ms != null) {
      const limit = Math.round(Math.max(before.ms * 1.3, before.ms + 100));
      if (now.ms > limit) problems.push(`${name}: ${now.ms} ms, the baseline had ${before.ms} ms (limit ${limit})`);
    }
  } else if (now.kind === "a11y") {
    for (const [rule, count] of Object.entries(now.violations)) {
      const had = before.violations?.[rule] ?? 0;
      if (count > had) problems.push(`${name}: accessibility rule ${rule} (${now.impact[rule]}) broken on ${count} elements, before ${had}`);
    }
  } else if (now.kind === "bundle") {
    for (const key of ["js_gzip_bytes", "css_gzip_bytes", "all_js_gzip_bytes", "all_css_gzip_bytes"]) {
      worse(name, key, now[key], before[key], key.startsWith("all_") ? SLACK.gzip_bytes_all : SLACK.gzip_bytes_start);
    }
  }
}
for (const name of Object.keys(baseline)) {
  if (!current[name] && name !== "bundle") problems.push(`${name}: in the baseline but not measured (a check vanished?)`);
}

if (args.has("--accept") || args.has("--update")) {
  const next = { ...baseline };
  for (const [name, now] of Object.entries(current)) {
    const before = baseline[name];
    if (args.has("--accept") || !before) {
      next[name] = now;
      continue;
    }
    const merged = { ...before };
    for (const [key, value] of Object.entries(now)) {
      if (typeof value === "number" && key !== "budget_ms") merged[key] = Math.min(value, before[key] ?? value);
    }
    if (now.kind === "a11y") {
      merged.violations = Object.fromEntries(
        Object.entries(before.violations ?? {})
          .map(([rule, had]) => [rule, Math.min(had, now.violations[rule] ?? 0)])
          .filter(([, n]) => n > 0),
      );
    }
    next[name] = merged;
  }
  writeFileSync(BASELINE, JSON.stringify(Object.fromEntries(Object.entries(next).sort()), null, 1) + "\n");
  console.log(`baseline written: ${BASELINE}`);
}

for (const n of notes) console.log(`  ${n}`);
if (problems.length && !args.has("--accept")) {
  console.error(`\nGate failed, ${problems.length} value(s) got worse:`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`\nGate passed: ${Object.keys(current).length} measurements, nothing got worse.`);
