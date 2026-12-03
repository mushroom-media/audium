// Entdecken stays short: a few playlists per section, the rest behind "Alle anzeigen", and ways
// in by country, decade and genre to overview pages. (axe and load times: a11y/perf.e2e.ts.)
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

const section = (page: Page, title: string) =>
  page.locator("main section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test.describe("Entdecken: sections and ways in", () => {
  test("no filter field; at most 8 per section, the rest on a page of its own", async ({ page }) => {
    await ready(page, "discover", "main section h2");
    await expect(page.locator("main input[type=search]")).toHaveCount(0);
    for (const s of await page.locator("main section .grid").all()) {
      expect(await s.locator("a.card").count()).toBeLessThanOrEqual(8);
    }
    const genreDecades = section(page, "Genre & Jahrzehnt");
    await expect(genreDecades.locator("a.card")).toHaveCount(8);
    const all = genreDecades.getByRole("link", { name: /^Alle anzeigen \(\d+\)/ });
    const n = Number(/\((\d+)\)/.exec((await all.textContent()) ?? "")![1]);
    expect(n).toBeGreaterThan(8);

    await all.click();
    await expect(page).toHaveURL(/\/discover\/group\/genre-decades$/);
    await expect(page.locator("main h1")).toHaveText("Genre & Jahrzehnt");
    await expect(page.locator("main a.card")).toHaveCount(n);
  });

  test("a decade opens all its playlists, also those of a genre in it", async ({ page }) => {
    await ready(page, "discover", "main section h2");
    const decades = page.locator(".way").filter({ has: page.getByRole("heading", { name: "Jahrzehnte", exact: true }) });
    await decades.getByRole("link", { name: /^80er/ }).click();
    await expect(page).toHaveURL(/\/discover\/decade\/1980$/);
    await expect(page.locator("main h1")).toHaveText("Die 80er");
    await expect(page.getByRole("heading", { name: "Jahrzehnte", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Genre & Jahrzehnt", exact: true })).toBeVisible();
    for (const title of await page.locator("main a.card .title").allTextContents()) expect(title).toMatch(/80er/);
  });

  test("a genre opens the genre and its decades", async ({ page }) => {
    await ready(page, "discover/genre/pop", "main a.card");
    await expect(page.locator("main h1")).toHaveText("Pop");
    await expect(page.locator("main a.card .title").first()).toHaveText("Pop");
    await expect(page.locator("main a.card .title").nth(1)).toHaveText(/^Pop der /);
  });

  test("an address that is no way in says so", async ({ page }) => {
    await ready(page, "discover/planet/mars", ".empty");
    await expect(page.locator(".empty")).toContainText("Diese Seite gibt es nicht.");
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("at most 4 per section", async ({ page }) => {
      await ready(page, "discover", "main section h2");
      for (const s of await page.locator("main section .grid").all()) {
        expect(await s.locator("a.card").count()).toBeLessThanOrEqual(4);
      }
      await expect(section(page, "Jahrzehnte").getByRole("link", { name: /^Alle anzeigen/ })).toBeVisible();
    });
  });
});
