// Size of the built web UI (dist/), gzip, for the gate (gate.mjs).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const gzipBytes = (file) => gzipSync(readFileSync(file), { level: 9 }).length;

/** The files a visit loads before the first page shows: those dist/index.html references and,
 * from there, every static import. Pages loaded later (import()) are not part of it. */
export function startFiles(dist) {
  const dir = join(dist, "assets");
  const html = readFileSync(join(dist, "index.html"), "utf8");
  // The entry script and the stylesheets; the modulepreload hints serve only as the check below.
  const asset = `["']\\.?\\/?assets\\/([^"']+)["']`;
  const referenced = [
    ...[...html.matchAll(new RegExp(`<script[^>]*\\bsrc=${asset}`, "g"))].map((m) => m[1]),
    ...[...html.matchAll(new RegExp(`<link[^>]*rel=["']stylesheet["'][^>]*href=${asset}`, "g"))].map((m) => m[1]),
  ];
  const start = new Set(referenced);
  const queue = referenced.filter((f) => f.endsWith(".js"));
  while (queue.length) {
    const code = readFileSync(join(dir, queue.pop()), "utf8");
    // Static imports only: `import "./x.js"`, `from "./x.js"` (any quote); import("./x.js") is later.
    for (const [, f] of code.matchAll(/(?:\bfrom|\bimport)\s*["'`]\.\/([^"'`]+\.js)["'`]/g)) {
      if (!start.has(f)) {
        start.add(f);
        queue.push(f);
      }
    }
  }
  // Vite lists the static imports as modulepreload too: one that was not found means the import
  // syntax above no longer matches the build, and the measurement would quietly shrink.
  const preloads = [...html.matchAll(/rel=["']modulepreload["'][^>]*href=["']\.?\/?assets\/([^"']+)["']/g)].map((m) => m[1]);
  const missed = preloads.filter((f) => !start.has(f));
  if (missed.length) throw new Error(`bundle: static imports not found (${missed.join(", ")}); update startFiles() in e2e/bundle.mjs`);
  return start;
}

/** gzip bytes at start (gated: what a phone loads first) and of all files (gated too: catches a
 * heavy library on a page that loads later). */
export function bundle(dist) {
  const dir = join(dist, "assets");
  if (!existsSync(dir) || !existsSync(join(dist, "index.html"))) return null;
  const start = startFiles(dist);
  const out = { js_gzip_bytes: 0, css_gzip_bytes: 0, all_js_gzip_bytes: 0, all_css_gzip_bytes: 0 };
  for (const f of readdirSync(dir)) {
    const kind = f.endsWith(".js") ? "js" : f.endsWith(".css") ? "css" : null;
    if (!kind) continue;
    const bytes = gzipBytes(join(dir, f));
    out[`all_${kind}_gzip_bytes`] += bytes;
    if (start.has(f)) out[`${kind}_gzip_bytes`] += bytes;
  }
  return { kind: "bundle", ...out };
}
