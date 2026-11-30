// Run with `node --test website/` (Node's built-in runner, no dependencies).
import assert from "node:assert/strict";
import { test } from "node:test";
import { dropMissingFonts } from "./fonts.mjs";

const CSS = `/* fonts */
@font-face { font-family: "Inter"; src: url("fonts/inter.woff2") format("woff2"); font-display: swap; }
@font-face { font-family: "Mono"; src: url("fonts/mono.woff2") format("woff2"); font-display: swap; }

:root { --bg: #111; }
body { font-family: "Inter", system-ui, sans-serif; }
`;

test("keeps @font-face rules whose file exists", () => {
  const out = dropMissingFonts(CSS, () => true);
  assert.equal(out, CSS);
});

test("drops @font-face rules whose file is missing, leaves the rest", () => {
  const out = dropMissingFonts(CSS, (url) => url === "fonts/inter.woff2");
  assert.match(out, /fonts\/inter\.woff2/);
  assert.doesNotMatch(out, /fonts\/mono\.woff2/);
  assert.match(out, /:root \{ --bg: #111; \}/);
  assert.match(out, /body \{ font-family/);
});

test("drops every @font-face rule when no font file exists", () => {
  const out = dropMissingFonts(CSS, () => false);
  assert.doesNotMatch(out, /@font-face/);
  assert.match(out, /:root/);
});

test("passes the url as written in the CSS, without quotes", () => {
  const seen = [];
  dropMissingFonts(`@font-face { src: url('a.woff2'); }\n@font-face { src: url(b.woff2); }`, (url) => {
    seen.push(url);
    return true;
  });
  assert.deepEqual(seen, ["a.woff2", "b.woff2"]);
});
