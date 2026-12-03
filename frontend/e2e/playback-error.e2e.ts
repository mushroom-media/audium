// A track that cannot be played must not leave the player saying it plays. The test library has
// no audio files, so every stream fails here: exactly the case to check.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

const bar = (page: Page) => page.locator("footer.bar");
const barTitle = (page: Page) => page.locator("footer.bar .slide:not([inert]) .title");

async function firstAlbum(page: Page): Promise<number> {
  const res = await page.request.get("/api/v1/albums?limit=50", { headers: { "X-Requested-With": "audium" } });
  expect(res.ok()).toBeTruthy();
  const { items } = (await res.json()) as { items: { id: number; track_count: number }[] };
  return items.find((a) => a.track_count >= 3)!.id;
}

test("a track that fails shows play again, is not marked as playing and the queue stays", async ({ page }) => {
  await ready(page, `albums/${await firstAlbum(page)}`, "main .row .title");
  const first = (await page.locator("main .row .title").first().textContent())!.trim();
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();

  await expect(bar(page).getByRole("status")).toBeVisible(); // the error message
  await expect(bar(page).getByRole("button", { name: "Abspielen", exact: true })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Pause", exact: true })).toHaveCount(0);
  // the row of the failed track offers to play it, not to pause it, and shows no level meter
  const row = page.locator("main .row").first();
  await expect(row.getByRole("button", { name: new RegExp(`${first} abspielen`) })).toBeVisible();
  await expect(row.locator(".eq")).toHaveCount(0);
  // and the queue does not move on by itself
  await page.waitForTimeout(1500);
  await expect(barTitle(page)).toHaveText(first);
});

test("play after a failure tries the stream again", async ({ page }) => {
  await ready(page, `albums/${await firstAlbum(page)}`, "main .row .title");
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await expect(bar(page).getByRole("status")).toBeVisible();

  const again = page.waitForRequest((r) => r.url().includes("/stream"), { timeout: 5000 });
  await bar(page).getByRole("button", { name: "Abspielen", exact: true }).click();
  await again;
});
