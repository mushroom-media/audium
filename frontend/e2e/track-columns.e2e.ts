// The column head above track lists on the desktop: on the rows' grid, staying at the top while
// the list scrolls, not on phones.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

const left = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!.x;

test("lines up with the rows and stays at the top while the list scrolls", async ({ page }) => {
  const playlist = (await apiJson<{ id: number; name: string }[]>(page, "/playlists")).find((p) => p.name === "Perf 2000")!.id;
  await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
  const head = page.locator("main .track-head");
  await expect(head).toHaveCount(1); // one per list, not per row
  await expect(head).toBeVisible();
  const cells = head.locator(":scope > span"); // #, title, album, duration
  // title and album start where the rows' title and album start
  expect(Math.abs((await cells.nth(1).boundingBox())!.x - (await left(page, "[role=listitem] .main")))).toBeLessThan(1);
  expect(Math.abs((await cells.nth(2).boundingBox())!.x - (await left(page, "[role=listitem] .album")))).toBeLessThan(1);
  await expect(cells.nth(2)).toHaveText("Album");

  const before = (await head.boundingBox())!.y;
  await page.locator("[role=listitem]").first().hover();
  await page.mouse.wheel(0, 3000);
  await expect(page.locator("[role=listitem] .title").first()).not.toBeInViewport();
  const after = (await head.boundingBox())!.y;
  expect(after).toBeLessThan(before);
  expect(after).toBeGreaterThanOrEqual(0); // stuck at the top of the list, under the top bar
  expect(await head.evaluate((el) => getComputedStyle(el.closest(".columns")!).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
});

test("an album has no album column", async ({ page }) => {
  const albums = await apiJson<{ items: { id: number; track_count: number }[] }>(page, "/albums?limit=20");
  await ready(page, `albums/${albums.items.find((a) => a.track_count >= 4)!.id}`, "main .row .title");
  const head = page.locator("main .track-head");
  await expect(head).toBeVisible();
  await expect(head).not.toContainText("Album");
  expect(Math.abs((await head.locator(":scope > span").nth(1).boundingBox())!.x - (await left(page, "main .row .main")))).toBeLessThan(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });
  test("there is no column head", async ({ page }) => {
    await ready(page, "favorites", "h1");
    await expect(page.locator("main .track-head")).toBeHidden();
  });
});
