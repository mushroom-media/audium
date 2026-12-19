// Run with `node --test "website/**/*.test.mjs"`.
import assert from "node:assert/strict";
import { test } from "node:test";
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
