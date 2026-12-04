// Renders the country flags for the chart playlist covers (backend/audium/analysis/chart_covers.py)
// as PNGs from flag-icons (https://github.com/lipis/flag-icons, MIT). Every flag of the set, so a
// list for a new country gets its flag without code. Run it again only for a new flag-icons version:
//
//   npm pack flag-icons && tar xzf flag-icons-*.tgz        # somewhere outside the repository
//   node scripts/make-flags.mjs <that folder>/package       # needs frontend/node_modules (Playwright)
//
// Writes backend/audium/data/flags/<code>.png (4:3, FLAG_W x FLAG_H) and copies the licence.
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FLAG_W = 128;
const FLAG_H = 96;
const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const src = process.argv[2];
if (!src) {
  console.error("usage: node scripts/make-flags.mjs <flag-icons package folder>");
  process.exit(2);
}
const out = join(root, "backend", "audium", "data", "flags");
mkdirSync(out, { recursive: true });

const require = createRequire(join(root, "frontend", "package.json"));
const { chromium } = require("@playwright/test");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: FLAG_W, height: FLAG_H }, deviceScaleFactor: 1 });
const dir = join(src, "flags", "4x3");
let n = 0;
// "xx" is flag-icons' placeholder for an unknown country: a list without a known code gets no flag.
for (const file of readdirSync(dir).filter((f) => f.endsWith(".svg") && f !== "xx.svg").sort()) {
  const svg = readFileSync(join(dir, file), "utf8");
  await page.setContent(
    `<style>*{margin:0}svg{display:block;width:${FLAG_W}px;height:${FLAG_H}px}</style>${svg}`,
  );
  writeFileSync(join(out, file.replace(/\.svg$/, ".png")), await page.screenshot({ omitBackground: true }));
  n++;
}
await browser.close();
copyFileSync(join(src, "LICENSE"), join(out, "LICENSE"));
console.log(`${n} flags in ${out}`);
