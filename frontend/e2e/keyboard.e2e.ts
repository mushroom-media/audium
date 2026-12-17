// Keyboard paths axe does not check (WCAG 2.4.1, 2.4.3): the first Tab reaches a link past the
// navigation, and it moves the focus to the page.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test("the first Tab offers to skip to the content, which then has the focus", async ({ page }) => {
  await ready(page, "./", ".page h1");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: /Zum Inhalt springen|Skip to content/ });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
  // On from there: the next Tab is inside the page, not back in the navigation. The heading shows
  // before the start page has loaded anything; with nothing to focus in `main` yet, Tab would
  // rightly go on past it (this made the test fail now and then). So wait until the page has a
  // control, as a person does before they press Tab.
  await expect(page.locator("main a[href], main button").first()).toBeVisible();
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

test.describe("dialogs and menus with the keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("now playing takes the focus, keeps Tab inside and gives it back", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await page.locator("[role=listitem] .row").first().dblclick();
    const opener = page.getByRole("button", { name: /Jetzt läuft öffnen|Open now playing/ });
    await opener.focus();
    await page.keyboard.press("Enter");
    const np = page.getByRole("dialog", { name: /Jetzt läuft|Now playing/ });
    await expect(np).toBeVisible();
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
    }
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(np).toBeHidden();
    await expect(opener).toBeFocused();
  });

  async function openNowPlaying(page: Page) {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await page.locator("[role=listitem] .row").first().dblclick();
    await page.getByRole("button", { name: /Jetzt läuft öffnen|Open now playing/ }).click();
    const np = page.getByRole("dialog", { name: /Jetzt läuft|Now playing/ });
    await expect(np).toBeVisible();
    return np;
  }

  test("Escape in the … menu of now playing closes only the menu and gives the focus back to …", async ({ page }) => {
    const np = await openNowPlaying(page);
    const more = np.getByRole("button", { name: /^Mehr zu / });
    await more.focus();
    await page.keyboard.press("Enter");
    // inside the aria-modal dialog, or screen readers hide the menu with the rest of the page
    const menu = np.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(np).toBeVisible();
    await expect(more).toBeFocused();
    // the next Escape closes the view
    await page.keyboard.press("Escape");
    await expect(np).toBeHidden();
  });

  test("Queue in now playing puts the focus into the queue, not on the button behind", async ({ page }) => {
    const np = await openNowPlaying(page);
    const queue = np.getByRole("button", { name: "Warteschlange" });
    await queue.focus();
    await page.keyboard.press("Enter");
    await expect(np).toBeHidden();
    const panel = page.getByRole("complementary", { name: "Warteschlange" });
    await expect(panel).toBeVisible();
    await expect(panel.locator(":focus")).toHaveCount(1);
  });

  test("a dialog gives the focus back to what opened it, and ArrowRight opens a submenu", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    const more = page.getByRole("button", { name: /^Mehr zu / }).first();
    await more.focus();
    await page.keyboard.press("Enter");
    const add = page.getByRole("menuitem", { name: /Zu Playlist hinzufügen|Add to playlist/ });
    await add.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("menuitem", { name: /Neue Playlist|New playlist/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    const newList = page.getByRole("button", { name: /Neue Playlist|New playlist/ }).first();
    await newList.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(newList).toBeFocused();
  });

  test("a queued track moves down by keyboard, is announced and keeps the focus", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    for (const row of [0, 1, 2]) {
      await page.locator("[role=listitem] .row").nth(row).click({ button: "right" });
      await page
        .getByRole("menuitem", { name: /Zur Warteschlange|Add to queue|Als Nächstes|Play next/ })
        .first()
        .click();
    }
    await page.keyboard.press("q");
    const panel = page.getByRole("complementary", { name: "Warteschlange" });
    await expect(panel).toBeVisible();
    const more = panel.getByRole("button", { name: /^Mehr zu / });
    await expect(more.nth(1)).toBeVisible();
    await more.first().focus();
    await page.keyboard.press("Enter");
    const down = page.getByRole("menuitem", { name: /Nach unten|Move down/ });
    await expect(down).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Nach oben|Move up/ })).toHaveCount(0); // already first
    await down.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("div[role=status].sr-only")).toContainText(/Platz 2|position 2/);
    await expect(more.nth(1)).toBeFocused();
  });

  test("a notice is said in the live region", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await page.locator("[role=listitem] .row").first().click({ button: "right" });
    await page
      .getByRole("menuitem", { name: /Zur Warteschlange|Add to queue|Als Nächstes|Play next/ })
      .first()
      .click();
    await expect(page.locator("div[role=status].sr-only")).not.toHaveText(""); // the app-wide one, not a page's own
  });
});
