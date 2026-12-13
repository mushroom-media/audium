// A double click on an own playlist in the sidebar plays it from the top; a single click only opens it.
// (The synthetic library has no audio files: the rows' state is checked, not the sound.)
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

const source = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}")?.source?.ref ?? null);

test("a double click on a sidebar playlist plays it, a single click only opens it", async ({ page }) => {
  await ready(page, "", "nav a.pl[href*='playlists/']");
  const link = page.locator("nav a.pl[href*='playlists/']").first();
  const id = (await link.getAttribute("href"))!.split("/").pop()!;
  const rows = page.locator("main [role=listitem] .row");

  await link.click();
  await expect(page).toHaveURL(new RegExp(`/playlists/${id}$`));
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("main .row.active")).toHaveCount(0);
  expect(await source(page)).not.toBe(`playlist:${id}`);

  await link.dblclick();
  await expect(rows.first()).toHaveClass(/\bactive\b/);
  await expect.poll(() => source(page)).toBe(`playlist:${id}`);
});
