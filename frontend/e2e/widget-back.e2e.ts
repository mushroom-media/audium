// Now Playing opened by the Android app's player widget: "back" closes Now Playing first and
// shows the page under it; only the next "back" leaves. The widget opens it from the app's
// script (followWidgets), not through a button in the page, so this does the same. "Back" is one
// step through the history, as Android's back does in the app (WebBack in app/plugin; the
// WebView's own goBack() skipped these entries and closed the app, see WebBackTest there).
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

/** Two albums of one artist, so the way back has two pages. */
async function ids(page: Page): Promise<{ artist: number; album: number }> {
  const heavy = await apiJson<{ items: { id: number }[] }>(page, "/artists?q=Perf%20Heavy%20Artist&limit=1");
  const artist = heavy.items[0].id;
  const albums = await apiJson<{ items: { id: number }[] }>(page, `/albums?artist_id=${artist}&limit=1`);
  return { artist, album: albums.items[0].id };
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

/** Opens Now Playing as the widget does: from script, the same `player.nowPlayingOpen = true`. */
async function openFromWidget(page: Page) {
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true })));
  await expect(nowPlaying(page)).toBeVisible();
}

const nowPlaying = (page: Page) => page.getByRole("dialog", { name: "Jetzt läuft" });
const back = (page: Page) => page.evaluate(() => history.back());
const firstEntry = (page: Page) =>
  page.evaluate(() => (window as unknown as { navigation: { currentEntry: { index: number } } }).navigation.currentEntry.index === 0);

test("app open: back closes Now Playing, then goes to the page before", async ({ page }) => {
  const i = await ids(page);
  await ready(page, `artists/${i.artist}`, "main h1");
  await open(page, `albums/${i.album}`, "main .row .title");
  await openFromWidget(page);

  await back(page);
  await expect(nowPlaying(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/albums/${i.album}$`));
  await expect(page.locator("main .row .title").first()).toBeVisible();

  await back(page);
  await expect(page).toHaveURL(new RegExp(`/artists/${i.artist}$`));
  await expect(page.locator("main h1")).toBeVisible();
});

test("cold start: back closes Now Playing on the start page, the next back leaves", async ({ page }) => {
  await ready(page, "./", ".page h1");
  await openFromWidget(page);

  await back(page);
  await expect(nowPlaying(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  // Nothing of the app before it: the next back goes to Android, which closes the app.
  expect(await firstEntry(page)).toBe(true);
});
