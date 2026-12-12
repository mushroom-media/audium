// The context menu: a right-click opens it where the mouse is, each kind of item has its own
// entries, the keyboard works, and axe finds nothing in the open menu (desktop popover, phone sheet).
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

const menu = (page: Page) => page.getByRole("menu");

async function rightClick(page: Page, selector: string, at = { x: 40, y: 10 }) {
  const box = (await page.locator(selector).first().boundingBox())!;
  const x = box.x + at.x;
  const y = box.y + at.y;
  await page.mouse.click(x, y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  return { x, y };
}

test.describe("context menu, desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a right-click on a track opens the menu at the mouse", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    const mouse = await rightClick(page, "[role=listitem] .row", { x: 300, y: 10 });
    const box = (await menu(page).boundingBox())!;
    expect(Math.round(box.x)).toBe(Math.round(mouse.x));
    expect(Math.round(box.y)).toBe(Math.round(mouse.y));
    await expect(menu(page).getByRole("menuitem", { name: "Als Nächstes spielen" })).toBeVisible();
    await scan(page, "desktop-menu-track");
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
  });

  test("the … button opens the menu below it, and the keyboard moves through it", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    const more = page.getByRole("button", { name: /^Mehr zu / }).first();
    await more.focus();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(menu(page)).toBeVisible();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    const button = (await more.boundingBox())!;
    expect((await menu(page).boundingBox())!.y).toBeGreaterThan(button.y + button.height);

    const items = menu(page).getByRole("menuitem");
    await expect(items.first()).toBeFocused();
    // a visible focus ring, not only a slightly different background
    expect(await items.first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(items.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(items.first()).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute("aria-expanded", "false");
  });

  test("albums, artists and playlists have their own menu", async ({ page }) => {
    await ready(page, "library?tab=albums", "a[href*='albums/']");
    await rightClick(page, "a[href*='albums/']");
    await expect(menu(page).getByRole("menuitem", { name: "Abspielen" })).toBeVisible();
    await expect(menu(page).getByRole("menuitem", { name: "Zum Künstler / zur Künstlerin" })).toBeVisible();
    await scan(page, "desktop-menu-album");
    await page.keyboard.press("Escape");

    await ready(page, "library?tab=artists", "a[href*='artists/']");
    await rightClick(page, "a[href*='artists/']");
    await expect(menu(page).getByRole("menuitem", { name: "Zufällig abspielen" })).toBeVisible();
    await page.keyboard.press("Escape");

    const sidebarList = page.locator("nav a.pl[href*='playlists/']").first();
    const own = (await sidebarList.locator(".pl-name").textContent())!.trim();
    await rightClick(page, "nav a.pl[href*='playlists/']");
    await expect(menu(page).getByRole("menuitem", { name: "Zur Warteschlange" })).toBeVisible();
    await menu(page).getByRole("menuitem", { name: "Zu Playlist hinzufügen" }).click();
    await expect(menu(page).getByRole("menuitem", { name: "Zurück" })).toBeFocused();
    // the playlist is no target for itself
    await expect(menu(page).getByRole("menuitem", { name: own, exact: true })).toHaveCount(0);
    // Escape goes back from the list of playlists first, then closes
    await page.keyboard.press("Escape");
    await expect(menu(page).getByRole("menuitem", { name: "Zu Playlist hinzufügen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
  });
});

test.describe("context menu, phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the … button opens a sheet", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await page
      .getByRole("button", { name: /^Mehr zu / })
      .first()
      .click();
    await expect(menu(page)).toBeVisible();
    await scan(page, "phone-menu-track");
  });

  test("a sheet opened with the keyboard takes the focus", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await page
      .getByRole("button", { name: /^Mehr zu / })
      .first()
      .focus();
    await page.keyboard.press("Enter");
    await expect(menu(page).getByRole("menuitem").first()).toBeFocused();
  });
});
