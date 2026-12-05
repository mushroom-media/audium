// "Back" goes the way one came, but never into a detour: a page opened again cuts the way back to
// it. Both with the app's arrow and with the browser's (or phone's) back, and the skipped pages
// never show on the way.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

interface Ids {
  playlist: number;
  x: number;
  y: number;
  albumA: number;
  albumB: number;
}

async function ids(page: Page): Promise<Ids> {
  const lists = await apiJson<{ id: number; name: string }[]>(page, "/playlists");
  const heavy = await apiJson<{ items: { id: number }[] }>(page, "/artists?q=Perf%20Heavy%20Artist&limit=1");
  const x = heavy.items[0].id;
  const albums = await apiJson<{ items: { id: number }[] }>(page, `/albums?artist_id=${x}&limit=2`);
  const others = await apiJson<{ items: { id: number }[] }>(page, "/artists?limit=3&offset=100");
  return {
    playlist: lists.find((p) => p.name === "Perf 2000")!.id,
    x,
    y: others.items.find((a) => a.id !== x)!.id,
    albumA: albums.items[0].id,
    albumB: albums.items[1].id,
  };
}

/** Opens a page the way a link in the app does (no page load). */
async function open(page: Page, path: string, ready: string) {
  await page.evaluate((p) => {
    const a = document.createElement("a");
    a.href = `${document.baseURI.replace(/\/[^/]*$/, "")}/${p}`;
    document.body.append(a);
    a.click();
    a.remove();
  }, path);
  await expect(page).toHaveURL(new RegExp(`/${path}$`));
  await expect(page.locator(ready).first()).toBeVisible();
}

/** Every path the app showed (router renders), from now on. */
async function recordPaths(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __shown: string[] };
    w.__shown = [];
    let last = location.pathname;
    new MutationObserver(() => {
      if (location.pathname !== last) {
        last = location.pathname;
        w.__shown.push(last);
      }
    }).observe(document.querySelector("main")!, { childList: true, subtree: true });
  });
}
const shown = (page: Page) => page.evaluate(() => (window as unknown as { __shown: string[] }).__shown.map((p) => p.replace(/^.*\/(\w+\/\d+)$/, "$1")));

const arrow = (page: Page) => page.locator("header button.back").click();
const browserBack = (page: Page) => page.evaluate(() => history.back());

for (const [how, back] of [
  ["the arrow", arrow],
  ["the browser's back", browserBack],
] as const) {
  test(`${how}: the same artist opened again skips the detour`, async ({ page }) => {
    const i = await ids(page);
    await ready(page, `playlists/${i.playlist}`, "[role=listitem] .title");
    await open(page, `artists/${i.x}`, "main h1");
    await open(page, `albums/${i.albumA}`, "main .row .title");
    await open(page, `artists/${i.x}`, "main h1");
    await open(page, `albums/${i.albumB}`, "main .row .title");
    await recordPaths(page);

    await back(page);
    await expect(page).toHaveURL(new RegExp(`/artists/${i.x}$`));
    await back(page);
    await expect(page).toHaveURL(new RegExp(`/playlists/${i.playlist}$`));
    await expect(page.locator("[role=listitem] .title").first()).toBeVisible();
    // Album A and the first visit of the artist never showed on the way.
    expect(await shown(page)).toEqual([`artists/${i.x}`, `playlists/${i.playlist}`]);
  });

  test(`${how}: another artist on the way cuts nothing`, async ({ page }) => {
    const i = await ids(page);
    await ready(page, `playlists/${i.playlist}`, "[role=listitem] .title");
    await open(page, `artists/${i.x}`, "main h1");
    await open(page, `albums/${i.albumA}`, "main .row .title");
    await open(page, `artists/${i.y}`, "main h1");
    await open(page, `albums/${i.albumB}`, "main .row .title");
    for (const path of [`artists/${i.y}`, `albums/${i.albumA}`, `artists/${i.x}`, `playlists/${i.playlist}`]) {
      await back(page);
      await expect(page).toHaveURL(new RegExp(`/${path}$`));
    }
  });
}

test("opened right on a page (no way back), the arrow leads to its parent page", async ({ page }) => {
  const i = await ids(page);
  await ready(page, `albums/${i.albumA}`, "main .row .title");
  await arrow(page);
  await expect(page).toHaveURL(/\/library\?tab=albums$/);
});
