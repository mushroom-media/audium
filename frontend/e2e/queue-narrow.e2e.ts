// The open queue must not squeeze the page (WCAG 1.4.10, 1.4.4): below 1280 px it lies over the
// page, which keeps its width; from 1280 px on it has a column of its own and the page still fits.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

const PAGES = [
  ["", "main h1"],
  ["library?tab=tracks", "main .row"],
  ["discover", "main h1"],
  ["settings", "main h1"],
] as const;

const width = (page: Page) => page.locator("#main").evaluate((main) => main.clientWidth);

/** Elements of the page that scroll sideways although they are not meant to (carousels are). */
const sideways = (page: Page) =>
  page
    .locator("#main")
    .evaluate((main) =>
      [main, ...main.querySelectorAll<HTMLElement>(".page, .scroller")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
    );

for (const windowWidth of [1024, 1279, 1280]) {
  test.describe(`${windowWidth} px`, () => {
    test.use({ viewport: { width: windowWidth, height: 768 } });

    test("the open queue leaves the page its room", async ({ page }) => {
      for (const [path, content] of PAGES) {
        await ready(page, path, content);
        const before = await width(page);
        await page.keyboard.press("q");
        const queue = page.locator(".queue");
        await expect(queue).toBeVisible();
        if (windowWidth < 1280) expect(await width(page), path).toBe(before);
        else expect(await width(page), path).toBeLessThan(before);
        expect(await sideways(page), path).toEqual([]);
        await page.keyboard.press("q");
        await expect(queue).toBeHidden();
      }
    });
  });
}

test.describe("1024 px, keyboard", () => {
  test.use({ viewport: { width: 1024, height: 768 } });

  test("the queue closes when the focus moves into the page it covers", async ({ page }) => {
    await ready(page, "library?tab=tracks", "main .row");
    await page.keyboard.press("q");
    const queue = page.locator(".queue");
    await expect(queue).toBeVisible();
    // Backwards from the queue's first button: the last control of the page.
    await queue.locator("button:visible").first().focus();
    await page.keyboard.press("Shift+Tab");
    await expect(queue).toBeHidden();
  });
});
