// Run with `node --test website/` (Node's built-in runner, no dependencies).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import de from "./i18n/de.mjs";
import en from "./i18n/en.mjs";
import { render } from "./page.mjs";

const PAGES = [
  { lang: "en", path: "/", label: "English", texts: en },
  { lang: "de", path: "/de/", label: "Deutsch", texts: de },
];
const html = (p) => render(p.texts, { lang: p.lang, path: p.path, alternates: PAGES, siteUrl: "", downloads: null });
const JARGON = /docker|subsonic|x86_64|arm64|agpl|flac|pwa|nas\b/i;
const plain = (s) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&");
const keys = (o, prefix = "") =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );

test("German and English have the same text keys", () => {
  assert.deepEqual(keys(de).sort(), keys(en).sort());
  assert.equal(de.tracks.items.length, en.tracks.items.length);
  assert.equal(de.who.cards.length, en.who.cards.length);
});

for (const p of PAGES) {
  const t = p.texts;
  test(`${p.lang}: first screen explains the product without technical terms`, () => {
    for (const s of [t.hero.title, t.hero.badge, t.hero.lead, ...t.hero.facts]) {
      assert.doesNotMatch(plain(s), JARGON, s);
    }
    assert.doesNotMatch(plain(t.hero.lead), /spotify|netflix|plex|jellyfin|navidrome/i);
  });

  test(`${p.lang}: order is who/what, how, features, install, apps, technology`, () => {
    const out = html(p);
    const ids = ["who", "how", "features", "install", "apps", "tech"].map((id) => out.indexOf(`id="${id}"`));
    assert.ok(ids.every((i) => i > 0), "every section exists");
    assert.deepEqual([...ids].sort((a, b) => a - b), ids);
    assert.ok(out.indexOf('id="tech"') > out.indexOf('id="apps"'));
  });

  test(`${p.lang}: every feature is numbered and has no abbreviation label`, () => {
    const out = html(p);
    const nums = [...out.matchAll(/<span class="num">(\d\d)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(nums, t.tracks.items.map((_, i) => String(i + 1).padStart(2, "0")));
    assert.ok(!out.includes('class="len"'));
    for (const it of t.tracks.items) assert.ok(!("len" in it));
  });

  test(`${p.lang}: install has the easy way before the terminal block`, () => {
    const out = html(p);
    assert.ok(out.indexOf(t.install.easy) > 0);
    assert.ok(out.indexOf(t.install.easy) < out.indexOf('class="terminal"'));
  });

  test(`${p.lang}: technical badges sit in the tech section with a plain explanation`, () => {
    const out = html(p);
    const tech = out.slice(out.indexOf('id="tech"'), out.indexOf('<section class="cta">'));
    for (const s of t.stats.items) assert.ok(tech.includes(`<b>${s.v}</b><span>${s.l}</span>`), s.v);
    assert.ok(tech.includes('id="speed"'));
    assert.ok(out.indexOf('class="stats"') > out.indexOf('id="install"'));
  });
}

for (const p of PAGES) {
  test(`${p.lang}: "who is it for" has three cards without technical terms`, () => {
    const out = html(p);
    const who = out.slice(out.indexOf('id="who"'), out.indexOf('id="how"'));
    assert.equal((who.match(/<article class="card">/g) || []).length, 3);
    assert.doesNotMatch(plain(who), /docker|subsonic|x86_64|arm64|flac/i);
  });
}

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
