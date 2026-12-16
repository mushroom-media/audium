// Space is play/pause only while nothing that uses Space has the focus. On a focused button,
// checkbox, menu item ... it must press that control instead (and leave the playback alone).
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

/** Press Space with the focus on `html`; tells whether the page's shortcut took the key and how often a click arrived. */
async function pressSpaceOn(page: Page, html: string | null): Promise<{ taken: boolean; clicks: number }> {
  await page.evaluate((markup) => {
    const w = window as unknown as { __space: { taken: boolean; clicks: number } };
    w.__space = { taken: false, clicks: 0 };
    document.getElementById("space-probe")?.remove();
    // Registered after the app's own handler, so defaultPrevented tells whether the app took the key.
    if (!(window as unknown as { __spaceListener?: boolean }).__spaceListener) {
      (window as unknown as { __spaceListener?: boolean }).__spaceListener = true;
      window.addEventListener("keydown", (e) => {
        if (e.key === " ") w.__space.taken = e.defaultPrevented;
      });
    }
    (document.activeElement as HTMLElement | null)?.blur();
    if (markup === null) return;
    const host = document.createElement("div");
    host.id = "space-probe";
    host.innerHTML = markup;
    host.addEventListener("click", () => w.__space.clicks++);
    document.body.append(host);
    host.querySelector<HTMLElement>("summary, button, input, a, [tabindex]")!.focus();
  }, html);
  await page.keyboard.press("Space");
  return page.evaluate(() => (window as unknown as { __space: { taken: boolean; clicks: number } }).__space);
}

test.describe("the Space key", () => {
  test.beforeEach(async ({ page }) => {
    await ready(page, "./", ".page h1");
  });

  test("without a focused control it is play/pause", async ({ page }) => {
    expect((await pressSpaceOn(page, null)).taken).toBe(true);
  });

  test("on a link it stays play/pause (a link does not use Space)", async ({ page }) => {
    expect((await pressSpaceOn(page, '<a href="#x">link</a>')).taken).toBe(true);
  });

  test("a focused button gets the press and the shortcut stays out of it", async ({ page }) => {
    const result = await pressSpaceOn(page, "<button>go</button>");
    expect(result).toEqual({ taken: false, clicks: 1 });
  });

  test("a focused checkbox is ticked by it", async ({ page }) => {
    const result = await pressSpaceOn(page, '<input type="checkbox" aria-label="probe">');
    expect(result).toEqual({ taken: false, clicks: 1 });
  });

  test("a <summary> opens its <details>", async ({ page }) => {
    const result = await pressSpaceOn(page, "<details><summary>more</summary>text</details>");
    expect(result).toEqual({ taken: false, clicks: 1 });
  });

  for (const role of ["button", "checkbox", "switch", "radio", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option"]) {
    test(`an element with role=${role} keeps Space for itself`, async ({ page }) => {
      expect((await pressSpaceOn(page, `<div role="${role}" tabindex="0" aria-label="probe">x</div>`)).taken).toBe(false);
    });
  }

  test("a menu item of the track menu is chosen, not play/pause", async ({ page }) => {
    await ready(page, "library?tab=tracks", "[role=listitem] .title");
    await page.locator("[role=listitem] .row").first().click({ button: "right" });
    const item = page.getByRole("menuitem").first();
    await expect(item).toBeFocused();
    await page.evaluate(() => {
      const w = window as unknown as { __taken?: boolean };
      window.addEventListener("keydown", (e) => (w.__taken = e.key === " " ? e.defaultPrevented : w.__taken), { once: true });
    });
    await page.keyboard.press("Space");
    expect(await page.evaluate(() => (window as unknown as { __taken?: boolean }).__taken)).toBe(false);
  });
});
