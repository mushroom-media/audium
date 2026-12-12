// The top of the page edge to edge, as in the Android app and installed web apps: the page is
// drawn under the phone's status bar (clock, battery), so every top bar has to start below it, or
// settings, search and back cannot be tapped. The status bar is simulated with CDP.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

const STATUS_BAR = 32;

/** The phone's status bar and gesture bar, as the Android app (edge to edge) reports them. */
async function insets(page: Page, top: number, bottom: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom } });
}

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

async function top(locator: Locator) {
  return (await locator.boundingBox())!.y;
}

/** Where an element can be seen from: its top, unless an ancestor that clips cuts it off. */
async function visibleTop(locator: Locator) {
  return locator.evaluate((el) => {
    let y = el.getBoundingClientRect().top;
    for (let up = el.parentElement; up; up = up.parentElement) {
      if (getComputedStyle(up).overflowY !== "visible") y = Math.max(y, up.getBoundingClientRect().top);
    }
    return y;
  });
}

/** Below the status bar and the first thing a tap at its centre reaches. */
async function tappable(locator: Locator, name: string) {
  await expect(locator, name).toBeVisible();
  const box = (await locator.boundingBox())!;
  expect(box.y, `${name} starts below the status bar`).toBeGreaterThanOrEqual(STATUS_BAR);
  const hit = await locator.evaluate(
    (el, [x, y]) => {
      const at = document.elementFromPoint(x, y);
      return !!at && (at === el || el.contains(at));
    },
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit, `${name} takes a tap`).toBe(true);
}

test.describe("with a status bar", () => {
  test.beforeEach(async ({ page }) => insets(page, STATUS_BAR, 40));

  test("the top bar starts below it, on the start page and on pages with a way back", async ({ page }) => {
    await ready(page, "", "header.top .top-logo");
    // exactly below it, not twice its height
    expect(await top(page.locator("header.top"))).toBe(STATUS_BAR);
    await tappable(page.locator("header.top .top-logo"), "the logo");

    // phones show the search field on the search page only
    await ready(page, "search", "header.top input[type=search]");
    expect(await top(page.locator("header.top"))).toBe(STATUS_BAR);
    await tappable(page.locator("header.top input[type=search]"), "search");

    await ready(page, "profile", "main h1");
    await tappable(page.getByRole("link", { name: "Einstellungen", exact: true }).first(), "settings");

    const albums = await apiJson<{ items: { id: number }[] }>(page, "/albums?limit=1");
    await ready(page, `albums/${albums.items[0].id}`, "main .row .title");
    await tappable(page.locator("header.top").getByRole("button", { name: "Zurück" }), "back");
  });

  test("the start page's logo scrolls away and leaves the status bar clean", async ({ page }) => {
    await ready(page, "", "header.top .top-logo");
    await page
      .locator(".page")
      .first()
      .evaluate((el) => el.scrollTo(0, 400));
    // nothing of the bar may be left in the status bar's 32 px
    await expect
      .poll(async () => {
        const box = (await page.locator("header.top").boundingBox())!;
        return box.y + box.height;
      })
      .toBeLessThanOrEqual(0);
  });

  test("the library's own top starts below it", async ({ page }) => {
    await ready(page, "library", ".lib h1");
    expect(await top(page.locator(".lib .top"))).toBe(STATUS_BAR);
    await tappable(page.locator(".lib .top a.logo"), "the library's logo");
    // scrolled, its top slides up, but nothing of it shows in the status bar
    await page.locator(".lib .list").evaluate((list) => {
      const scroller = [list, ...list.querySelectorAll("*")].find((el) => el.scrollHeight > el.clientHeight + 400)!;
      scroller.scrollTo(0, 400);
    });
    await expect.poll(async () => (await page.locator(".lib .top").boundingBox())!.y).toBeLessThan(STATUS_BAR);
    expect(await visibleTop(page.locator(".lib .top"))).toBeGreaterThanOrEqual(STATUS_BAR);
  });

  test("now playing and the queue start below it, once", async ({ page }) => {
    const albums = await apiJson<{ items: { id: number }[] }>(page, "/albums?limit=1");
    await ready(page, `albums/${albums.items[0].id}`, "main .row .title");
    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    await page.locator("footer.bar .slide:not([inert]) .title").tap(); // the phone's way in
    const np = page.getByRole("dialog", { name: "Jetzt läuft" });
    await expect(np).toBeVisible();
    await expect.poll(() => top(np)).toBe(STATUS_BAR);
    await expect.poll(() => top(np.locator(".top"))).toBe(STATUS_BAR);
    await tappable(np.getByRole("button", { name: "Schließen" }), "close now playing");

    await np.getByRole("button", { name: "Warteschlange" }).click();
    const queue = page.getByRole("complementary", { name: "Warteschlange" });
    await expect(queue).toBeVisible();
    await expect.poll(() => top(queue.locator("header"))).toBe(STATUS_BAR);
    await tappable(queue.getByRole("button", { name: "Zurück" }), "back from the queue");
  });
});

// A phone browser's tab has no status bar over the page: everything stays at the very top.
test("without a status bar the top bar stays at the top", async ({ page }) => {
  await ready(page, "", "header.top .top-logo");
  expect(await top(page.locator("header.top"))).toBe(0);
  await ready(page, "library", ".lib h1");
  expect(await top(page.locator(".lib .top"))).toBe(0);
});
