// Entdecken stays short: a few playlists per section, the rest behind "Alle anzeigen", and tiles
// for genres, countries and decades, each opening its overview page. Every overview page looks
// the same; on a phone its sections scroll sideways. (axe and load times: a11y/perf.e2e.ts.)
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

const section = (page: Page, title: string) =>
  page.locator("main section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test.describe("Entdecken: sections and tiles", () => {
  test("no filter field; at most 8 per section; genres of a decade only on the overview pages", async ({ page }) => {
    await ready(page, "discover", "main section h2");
    await expect(page.locator("main input[type=search]")).toHaveCount(0);
    for (const s of await page.locator("main section .grid").all()) {
      expect(await s.locator("a.card").count()).toBeLessThanOrEqual(8);
    }
    await expect(page.getByRole("heading", { name: "Genre & Jahrzehnt", exact: true })).toHaveCount(0);
    // The old address of that section still lists them all.
    await ready(page, "discover/group/genre-decades", "main a.card");
    await expect(page.locator("main h1")).toHaveText("Genre & Jahrzehnt");
    expect(await page.locator("main a.card").count()).toBeGreaterThan(8);
  });

  test("a decade's tile opens all its playlists, also those of a genre in it", async ({ page }) => {
    await ready(page, "discover", "main section h2");
    await section(page, "Jahrzehnte").getByRole("link", { name: /^80er/ }).click();
    await expect(page).toHaveURL(/\/discover\/decade\/1980$/);
    await expect(page.locator("main h1")).toHaveText("Die 80er");
    await expect(page.getByRole("heading", { name: "Jahrzehnte", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Genre & Jahrzehnt", exact: true })).toBeVisible();
    for (const title of await page.locator("main a.card .title").allTextContents()) expect(title).toMatch(/80er/);
  });

  test("a genre's tile opens the whole genre, its genres and their decades", async ({ page }) => {
    await ready(page, "discover", "main section h2");
    const tile = section(page, "Genres").locator("a.tile").first();
    const name = ((await tile.locator(".name").textContent()) ?? "").trim();
    await tile.click();
    await expect(page).toHaveURL(/\/discover\/genre\/[^/]+$/);
    await expect(page.locator("main h1")).toHaveText(name);
    await expect(page.locator("main a.tile .name")).toHaveText(`Alles aus ${name}`);
    await expect(page.locator("main a.card").first()).toBeVisible();
  });

  test("an old genre address still works", async ({ page }) => {
    await ready(page, "discover/genre/pop", "main a.card");
    await expect(page.locator("main h1")).toHaveText("Pop");
    await expect(page.getByText(/^Pop der /).first()).toBeVisible();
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
    });

    test("an overview page is one row per section that scrolls sideways", async ({ page }) => {
      await ready(page, "discover/decade/1980", "main a.card");
      for (const grid of await page.locator("main section .grid").all()) {
        const tops = await grid
          .locator(":scope > a")
          .evaluateAll((cards) => cards.map((c) => Math.round(c.getBoundingClientRect().top)));
        expect(new Set(tops).size).toBe(1);
      }
    });
  });
});
