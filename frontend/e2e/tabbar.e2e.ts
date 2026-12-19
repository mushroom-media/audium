// The tab bar at the bottom of phones: its tabs share the whole width, whether "Entdecken" is in it
// or not. Without a server (the app's local music, offline with downloads) the source cannot
// discover, and the bar has four tabs: those used to fill only four of five columns, so "Profil"
// stood in the middle with an empty column at its right.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

const tabs = (page: Page) => page.locator("nav.tabs a");

/** The bar's tabs side by side over its whole width: no gap at either end or between them, all of
 * one width and each at least 48 px wide and high (Android's touch target). */
async function spread(page: Page, count: number) {
  await expect(tabs(page)).toHaveCount(count);
  const bar = (await page.locator("nav.tabs").boundingBox())!;
  const boxes = await tabs(page).evaluateAll((links) =>
    links.map((a) => {
      const r = a.getBoundingClientRect();
      return { x: r.x, right: r.right, width: r.width, height: r.height };
    }),
  );
  expect(boxes[0].x).toBeCloseTo(bar.x, 0);
  expect(boxes[count - 1].right, "the last tab ends at the bar's right edge").toBeCloseTo(bar.x + bar.width, 0);
  for (let i = 1; i < count; i++) expect(boxes[i].x, `tab ${i + 1} follows tab ${i}`).toBeCloseTo(boxes[i - 1].right, 0);
  for (const box of boxes) {
    expect(box.width).toBeCloseTo(bar.width / count, 0);
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
}

test("five tabs share the whole width", async ({ page }) => {
  await ready(page, "", "nav.tabs a");
  await spread(page, 5);
  await expect(tabs(page).last()).toHaveText("Profil");
});

test("four tabs without Entdecken share the whole width", async ({ page }) => {
  await ready(page, "", "nav.tabs a");
  // The web build always talks to a server, which can discover; the app's sources without it
  // (local music, offline) do not run in a browser. The bar then holds the same links less this
  // one, so the test takes it out of the page: the layout is what is tested here.
  await tabs(page)
    .filter({ hasText: "Entdecken" })
    .evaluate((a) => a.remove());
  await spread(page, 4);
  await expect(tabs(page).last()).toHaveText("Profil");
});

test("at 320 px the five tabs still fit and keep 48 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await ready(page, "", "nav.tabs a");
  await spread(page, 5);
});

test("in landscape no tab lies under a side system bar or a notch", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 360 });
  await ready(page, "", "nav.tabs a");
  // A browser cannot fake env(safe-area-inset-*): the page reads it through these variables.
  const left = 48;
  const right = 32;
  await page.evaluate(
    ([l, r]) => {
      document.documentElement.style.setProperty("--safe-left", `${l}px`);
      document.documentElement.style.setProperty("--safe-right", `${r}px`);
    },
    [left, right],
  );
  const boxes = await tabs(page).evaluateAll((links) =>
    links.map((a) => {
      const r = a.getBoundingClientRect();
      return { x: r.x, right: r.right, width: r.width };
    }),
  );
  expect(boxes[0].x, "the first tab starts after the left bar").toBeGreaterThanOrEqual(left);
  expect(boxes[boxes.length - 1].right, "the last tab ends before the right bar").toBeLessThanOrEqual(800 - right);
  for (const box of boxes) expect(box.width).toBeGreaterThanOrEqual(48);
});
