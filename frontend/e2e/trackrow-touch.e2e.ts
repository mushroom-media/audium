// On touch screens a tap anywhere on a track row plays it, also on the artist and the album: they
// are plain text there. The way to the artist or album is the row's menu. With a mouse they stay links.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

const barTitle = (page: Page) => page.locator("footer.bar .slide:not([inert]) .title");
const firstRow = (page: Page) => page.locator("[role=listitem] .row").first();

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("a tap on the artist plays the track and stays on the page", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    const row = firstRow(page);
    const title = (await row.locator(".title").textContent())!.trim();
    await expect(row.locator(".artist a")).toHaveCount(0);
    await row.locator(".artist").tap();
    await expect(barTitle(page)).toHaveText(title);
    expect(new URL(page.url()).pathname).not.toMatch(/\/artists\//);
  });

  test("targets are 24 px or more: the play button on the cover, the A–Z strip", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    const row = firstRow(page);
    // The row's play button lies on its cover: not an invisible 1 px tab stop. Centred and
    // smaller than the cover, so short artist links beside it keep their 24 px of space.
    const play = (await row.locator("button.num").boundingBox())!;
    const cover = (await row.locator(".thumb").boundingBox())!;
    expect(play.width).toBeGreaterThanOrEqual(24);
    expect(play.height).toBeGreaterThanOrEqual(24);
    expect(play.x).toBeGreaterThanOrEqual(cover.x);
    expect(play.x + play.width).toBeLessThanOrEqual(cover.x + cover.width);
    expect(Math.abs(play.x + play.width / 2 - (cover.x + cover.width / 2))).toBeLessThanOrEqual(2);
    expect(Math.abs(play.y + play.height / 2 - (cover.y + cover.height / 2))).toBeLessThanOrEqual(2);
    // The A–Z strip is one target, 24 px wide, with no small buttons in it.
    const strip = page.locator(".index");
    await expect(strip).toBeVisible();
    expect((await strip.boundingBox())!.width).toBeGreaterThanOrEqual(24);
    await expect(strip.locator("button")).toHaveCount(0);
  });

  test("the artist and the album are reached through the row's menu", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await firstRow(page)
      .getByRole("button", { name: /^Mehr zu / })
      .tap();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: /^(Zum Künstler|Zu )/ }).first()).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Zum Album" })).toBeVisible();
  });
});

test.describe("on a touch tablet", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

  test("a tap on the album plays the track", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    const row = firstRow(page);
    const title = (await row.locator(".title").textContent())!.trim();
    await expect(row.locator("a.album")).toHaveCount(0);
    await row.locator(".album").tap();
    await expect(barTitle(page)).toHaveText(title);
    expect(new URL(page.url()).pathname).not.toMatch(/\/albums\//);
  });
});

test("with a mouse the artist and the album stay links", async ({ page }) => {
  await ready(page, "library?tab=tracks", "[role=listitem] .title");
  const row = firstRow(page);
  await expect(row.locator(".artist a").first()).toHaveAttribute("href", /\/artists\/\d+/);
  await expect(row.locator("a.album")).toHaveAttribute("href", /\/albums\/\d+/);
});
