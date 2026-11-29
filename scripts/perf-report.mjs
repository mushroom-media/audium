// The report of scripts/perf-local.sh as Markdown: node scripts/perf-report.mjs <tracks> <api.json> <browser dir>
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [tracks, apiFile, browserDir] = process.argv.slice(2);
const n = (x) => Number(x).toLocaleString("en");
const flag = (ms, budget) => (ms <= budget ? "ok" : `**over** (+${Math.round(ms - budget)} ms)`);
const lines = [`# Load test with ${n(tracks)} tracks`, "", `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, ""];

const browser = existsSync(browserDir)
  ? readdirSync(browserDir)
      .filter((f) => f.startsWith("perf-") && f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(browserDir, f), "utf8")))
  : [];
lines.push("## In the browser (until the content is on screen, median of 3 runs)", "");
if (browser.length) {
  lines.push("| Page | Time | Budget | | Requests | Covers | DOM elements |", "|---|---:|---:|---|---:|---:|---:|");
  for (const m of browser.sort((a, b) => b.ms - a.ms)) {
    lines.push(`| ${m.name.replace(/^perf-/, "")} | ${n(m.ms)} ms | ${n(m.budget_ms)} ms | ${flag(m.ms, m.budget_ms)} | ${m.requests} | ${m.covers} | ${n(m.dom_nodes)} |`);
  }
} else lines.push("No measurements (did the browser checks run?).");

const api = existsSync(apiFile) ? JSON.parse(readFileSync(apiFile, "utf8")) : {};
lines.push("", "## API requests (server side, median of 5 warm runs)", "");
if (Object.keys(api).length) {
  lines.push("| Request | Time | Budget | | SQL statements |", "|---|---:|---:|---|---:|");
  for (const [name, r] of Object.entries(api).sort((a, b) => b[1].ms - a[1].ms)) {
    lines.push(`| ${name} | ${r.ms} ms | ${r.budget_ms} ms | ${flag(r.ms, r.budget_ms)} | ${r.statements} |`);
  }
} else lines.push("No measurements (did the API checks run?).");

// Heavy and light case side by side (library made with --scenarios): a big artist, album or
// playlist should load about as fast as a tiny one. Slower than twice and by more than 50 ms
// (below that it is noise) is marked.
const PAIRS = [
  ["Artist: 400 albums, 300 appearances / one track", "artist-heavy", "artist-solo", "artist", "artist-solo"],
  ["Its albums", null, null, "artist-albums", "artist-solo-albums"],
  ['Its "appears on"', null, null, "artist-appears-on", "artist-solo-appears-on"],
  ["Album: box set of 200 tracks / single", "album-box", "album-single", "album-box", "album-single"],
  ["Album: normal (8 tracks) / single", "album", "album-single", null, null],
  ["Playlist: 20,000 tracks / 1 track", "playlist-20000", "playlist-1", "playlist-first", "playlist-1-first"],
  ["Playlist: 2,000 tracks / 1 track", "playlist-2000", "playlist-1", null, null],
  ["Playlist: last page of 20,000 / 1 track", "playlist-20000-end", null, "playlist-end", "playlist-1-first"],
  ["Search: many hits / exactly one", "search", "search-unique", "search", "search-unique"],
  ["Track list: jump to 60 % / first page", "library-tracks-jump", "library-tracks", "tracks-jump", "tracks-first"],
];
const ms = Object.fromEntries(browser.map((m) => [m.name.replace(/^perf-/, ""), m.ms]));
const cell = (heavy, light) => {
  if (heavy == null || light == null) return "–";
  const ratio = light > 0 ? heavy / light : 1;
  const text = `${Math.round(heavy)} / ${Math.round(light)} ms (×${ratio.toFixed(1)})`;
  return ratio > 2 && heavy - light > 50 ? `**${text}**` : text;
};
const rows = PAIRS.map(([label, bh, bl, ah, al]) => [label, cell(ms[bh], ms[bl]), cell(api[ah]?.ms, api[al]?.ms)]).filter(
  ([, b, a]) => b !== "–" || a !== "–",
);
lines.push("", "## Same speed? Heavy / light case", "");
if (rows.length) {
  lines.push("Marked: the heavy case takes more than twice as long, and more than 50 ms longer.", "");
  lines.push("| Case | Browser | API |", "|---|---:|---:|");
  for (const r of rows) lines.push(`| ${r.join(" | ")} |`);
} else lines.push("No light cases measured: the library was made without --scenarios (scripts/perf-local.sh --fresh).");

const over = [...browser.filter((m) => m.ms > m.budget_ms), ...Object.values(api).filter((r) => r.ms > r.budget_ms)].length;
lines.push("", over ? `${over} value(s) over the budget made for 100,000 tracks.` : "Everything within the budgets made for 100,000 tracks.");
console.log(lines.join("\n"));
