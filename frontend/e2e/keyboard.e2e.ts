// Keyboard paths axe does not check (WCAG 2.4.1, 2.4.3): the first Tab reaches a link past the
// navigation, and it moves the focus to the page.
import { expect, test } from "@playwright/test";
import { ready } from "./axe";

test("the first Tab offers to skip to the content, which then has the focus", async ({ page }) => {
  await ready(page, "./", ".page h1");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: /Zum Inhalt springen|Skip to content/ });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
  // On from there: the next Tab is inside the page, not back in the navigation.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("main"))).toBe(true);
});

test("each page says which it is in the browser tab and to screen readers", async ({ page }) => {
  await ready(page, "./", ".page h1");
  await expect(page).toHaveTitle(/^(Start|Home) – audium$/);
  await ready(page, "library?tab=albums", "a[href*='albums/']");
  await expect(page).toHaveTitle(/^(Bibliothek|Library) – audium$/);
});

test("notices are said through a live region that is always there", async ({ page }) => {
  await ready(page, "./", ".page h1");
  await expect(page.locator("[role=status].sr-only")).toHaveCount(1);
});
