// Phones: search and Entdecken are one tab. Entdecken starts with the search field, which opens the
// search page (keyboard up, "Zuletzt gesucht" below); the arrow leads back. Wide windows keep both apart.
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

const entry = (page: Page) => page.locator("a.search-entry");
const field = (page: Page) => page.locator("header.top input[type=search]");

test.describe("phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("Entdecken starts with the search field; its tab is called Suche and is the second", async ({ page }) => {
    await ready(page, "discover", "a.search-entry");
    await expect(page.locator("nav.tabs a", { hasText: "Suche" })).toHaveCount(1);
    await expect(page.locator("nav.tabs a").nth(1)).toHaveText("Suche");
    await expect(page.locator("nav.tabs a", { hasText: "Entdecken" })).toHaveCount(0);
    await expect(entry(page)).toHaveAccessibleName("Suche: Titel, Künstler, Alben");
    // above the page's heading
    const e = (await entry(page).boundingBox())!;
    const h = (await page.locator("main h1").boundingBox())!;
    expect(e.y).toBeLessThan(h.y);
    expect(e.height).toBeGreaterThanOrEqual(48);
  });

  test("the field opens the search with the keyboard up and the last searches below; back leads to Entdecken", async ({ page }) => {
    // Something to be listed: a search with Enter is remembered.
    await ready(page, "search", "header.top input[type=search]");
    await field(page).fill("Heavy");
    await field(page).press("Enter");
    await expect(page.locator(".tracks .row .title").first()).toBeVisible();
    await field(page).fill("");

    await page.goto("discover");
    await expect(entry(page)).toBeVisible();
    await entry(page).click();
    await expect(page).toHaveURL(/\/search$/);
    await expect(field(page)).toBeFocused();
    await expect(page.getByRole("heading", { name: "Zuletzt gesucht" })).toBeVisible();
    await expect(page.locator(".recent a", { hasText: "Heavy" })).toBeVisible();
    // the tab of Entdecken stays the current one
    await expect(page.locator("nav.tabs a[aria-current=page]")).toHaveText("Suche");

    // typing shows the results
    await field(page).fill("Heavy");
    await expect(page.locator(".tracks .row .title").first()).toBeVisible();

    await page.locator("header.top button.back").click();
    await expect(page).toHaveURL(/\/discover$/);
    await expect(entry(page)).toBeVisible();
  });

  test("the phone's own back goes the same way", async ({ page }) => {
    await ready(page, "discover", "a.search-entry");
    await entry(page).click();
    await expect(field(page)).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/\/discover$/);
  });

  test("the search page is accessible with the last searches", async ({ page }) => {
    await ready(page, "search", "header.top input[type=search]");
    await field(page).fill("Heavy");
    await field(page).press("Enter");
    await field(page).fill("");
    await expect(page.getByRole("heading", { name: "Zuletzt gesucht" })).toBeVisible();
    await scan(page, "phone-search-recent");
  });
});

test.describe("wide window", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("search and Entdecken stay apart, no search field in the page", async ({ page }) => {
    await ready(page, "discover", "main h1");
    await expect(entry(page)).toBeHidden();
    await expect(page.locator("nav.tabs")).toBeHidden();
    await expect(page.locator("header.top input[type=search]")).toBeVisible();
    await expect(page.locator("nav.side a", { hasText: "Entdecken" })).toBeVisible();
  });
});
