// The tab bar at the bottom: its tabs share the whole width, with "Entdecken" (a server) and
// without it (ticket "Android: Menüleiste unten gleichmäßig verteilen"). The web test
// (e2e/tabbar.e2e.ts) can only take the tab out of the page; here the app gets there itself:
// offline with a download, the source cannot discover.
import { type Page } from "@playwright/test";
import { downloadAlbum, expect, login, offline, test } from "./app";

const tabs = (page: Page) => page.locator("nav.tabs a");

/** Side by side over the bar's whole width, all of one width, each at least 48 px wide and high. */
async function spread(page: Page, labels: string[]) {
  await expect(tabs(page)).toHaveText(labels);
  const bar = (await page.locator("nav.tabs").boundingBox())!;
  const width = await page.evaluate(() => innerWidth);
  expect(bar.x).toBeCloseTo(0, 0);
  expect(bar.width, "the bar spans the screen").toBeCloseTo(width, 0);
  const boxes = await tabs(page).evaluateAll((links) => links.map((a) => a.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes[0].x).toBeCloseTo(bar.x, 0);
  expect(boxes.at(-1)!.right, "the last tab ends at the bar's right edge").toBeCloseTo(bar.x + bar.width, 0);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x, `tab ${i + 1} follows tab ${i}`).toBeCloseTo(boxes[i - 1].right, 0);
  for (const box of boxes) {
    expect(box.width).toBeCloseTo(bar.width / labels.length, 0);
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
}

test("with a server, four tabs share the whole width (search is part of Entdecken)", async ({ app: { page } }) => {
  await login(page);
  await spread(page, ["Start", "Bibliothek", "Entdecken", "Profil"]);
});

test("offline with a download, four tabs without Entdecken share the whole width", async ({ device, link, app: { page } }) => {
  await login(page);
  await downloadAlbum(page);
  offline(device, link);
  await expect(page.locator(".link-note.offline")).toContainText("Du bist offline");
  await spread(page, ["Start", "Suche", "Bibliothek", "Profil"]);
});
