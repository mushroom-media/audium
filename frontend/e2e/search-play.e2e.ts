// A track played from the search comes into the queue alone, without the other hits (with endless
// playback its radio follows; that part is in player.search.test.ts).
import { expect, test } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

test("a track from the search is queued alone", async ({ page }) => {
  await ready(page, "search?q=Heavy", ".tracks .row .title");
  const rows = page.locator(".tracks .row");
  expect(await rows.count()).toBeGreaterThan(2);
  const title = (await rows.nth(1).locator(".title").textContent())!.trim();
  await rows.nth(1).locator("button.num").click();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}").tracks?.length ?? 0))
    .toBe(1);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}"));
  expect(saved.tracks[0].title).toBe(title);
});
