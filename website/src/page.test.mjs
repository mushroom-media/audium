// Run with `node --test website/` (Node's built-in runner, no dependencies).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import de from "./i18n/de.mjs";
import en from "./i18n/en.mjs";
import { render } from "./page.mjs";

const alternates = [
  { lang: "en", path: "/", label: "EN" },
  { lang: "de", path: "/de/", label: "DE" },
];

for (const [lang, texts] of [["en", en], ["de", de]]) {
  test(`${lang}: the install commands are a labelled region with a copy status`, () => {
    const html = render(texts, { lang, path: lang === "en" ? "/" : "/de/", alternates, siteUrl: "", downloads: null });
    assert.match(html, /<pre tabindex="0" role="region" aria-label="[^"]+">/);
    assert.match(html, /<span class="sr-only" role="status" data-copy-status><\/span>/);
  });
}

// The copy button runs main.js against a minimal page: button text and status region.
test("copy button announces the result in the status region and resets it", async () => {
  const code = await readFile(new URL("../public/assets/main.js", import.meta.url), "utf8");
  const status = { textContent: "" };
  let click;
  const button = {
    textContent: "Copy",
    dataset: { copy: "docker compose up -d", done: "Copied" },
    parentElement: { querySelector: (sel) => (sel === "[data-copy-status]" ? status : null) },
    addEventListener: (_type, fn) => (click = fn),
  };
  const timers = [];
  const written = [];
  vm.runInNewContext(code, {
    navigator: { userAgent: "x", platform: "", maxTouchPoints: 0, clipboard: { writeText: async (s) => written.push(s) } },
    document: { querySelectorAll: (sel) => (sel === "button[data-copy]" ? [button] : []), querySelector: () => null },
    setTimeout: (fn) => timers.push(fn),
  });
  await click();
  assert.deepEqual(written, ["docker compose up -d"]);
  assert.equal(button.textContent, "Copied");
  assert.equal(status.textContent, "Copied");
  timers[0]();
  assert.equal(button.textContent, "Copy");
  assert.equal(status.textContent, "");
});

test("copy button changes nothing when the clipboard is refused", async () => {
  const code = await readFile(new URL("../public/assets/main.js", import.meta.url), "utf8");
  const status = { textContent: "" };
  let click;
  const button = {
    textContent: "Copy",
    dataset: { copy: "x", done: "Copied" },
    parentElement: { querySelector: () => status },
    addEventListener: (_type, fn) => (click = fn),
  };
  vm.runInNewContext(code, {
    navigator: { userAgent: "x", platform: "", maxTouchPoints: 0, clipboard: { writeText: async () => { throw new Error("denied"); } } },
    document: { querySelectorAll: (sel) => (sel === "button[data-copy]" ? [button] : []), querySelector: () => null },
    setTimeout: () => assert.fail("no reset timer expected"),
  });
  await click();
  assert.equal(button.textContent, "Copy");
  assert.equal(status.textContent, "");
});
