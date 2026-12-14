// A short gap in the connection (Wi-Fi change, server restart) must not show: no notice, the page
// is not rebuilt, and an action taken meanwhile reaches the server once it is back. A long gap
// shows the notice, and the page is still the same afterwards.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

// Low, so the album page scrolls.
test.use({ viewport: { width: 1440, height: 480 } });

// The notice hides itself after a few seconds; a small mark stays while the server is away.
const notice = ".link-note.offline, .link-mark";

/** The element that scrolls the page (it differs from page to page). */
const SCROLLER = `(() => [document.querySelector("main"), ...document.querySelectorAll("main *")].find((e) => e && e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)) ?? null)()`;

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

async function anAlbum(page: Page): Promise<number> {
  const albums = await apiJson<{ items: { id: number }[] }>(page, "/albums?sort=title&limit=1&offset=50");
  return albums.items[0].id;
}

/** Marks the page in view and records whether the notice ever showed. */
async function watch(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __page: Element | null; __noticeSeen: boolean };
    w.__page = document.querySelector("main .page, main > *");
    w.__noticeSeen = false;
    new MutationObserver(() => {
      if (document.querySelector(".link-note, .link-mark")) w.__noticeSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
}

const state = (page: Page) =>
  page.evaluate((find) => {
    const w = window as unknown as { __page: Element | null; __noticeSeen: boolean };
    return { sameElement: !!w.__page?.isConnected, noticeSeen: w.__noticeSeen, scrollY: (eval(find) as Element | null)?.scrollTop ?? 0 };
  }, SCROLLER);

/** Nothing from the server for `ms`: every request (API, health, covers, streams) fails. */
async function cut(page: Page, ms: number, during?: () => Promise<void>) {
  await page.route("**/api/**", (route) => route.abort("internetdisconnected"));
  await during?.();
  await page.waitForTimeout(ms);
  await page.unroute("**/api/**");
}

async function favorite(page: Page, album: number): Promise<boolean> {
  const ids = await apiJson<{ ids: number[] }>(page, "/favorites/album/ids");
  return ids.ids.includes(album);
}

for (const [name, ms, shows] of [
  ["a gap of 2 s", 2000, false],
  ["a gap of 30 s", 30_000, true],
] as const) {
  test(`${name}: ${shows ? "the notice shows" : "nothing shows"}, the page stays, the action arrives`, async ({ page }) => {
    test.setTimeout(120_000);
    const album = await anAlbum(page);
    if (await favorite(page, album)) await page.request.delete(`/api/v1/favorites/album/${album}`, { headers: { "X-Requested-With": "audium" } });
    await ready(page, `albums/${album}`, "main .row .title");
    await page.evaluate((find) => {
      const el = eval(find) as Element;
      el.scrollTop = 120;
    }, SCROLLER);
    await watch(page);
    const heart = page.getByRole("button", { name: "Zu Lieblingsalben" });

    await cut(page, ms, () => heart.click());

    if (shows) await expect(page.locator(notice)).toBeHidden({ timeout: 15_000 });
    // The action was sent once the server answered again.
    await expect.poll(() => favorite(page, album), { timeout: 15_000 }).toBe(true);
    const after = await state(page);
    expect(after.noticeSeen).toBe(shows);
    expect(after.sameElement, "the page was rebuilt").toBe(true);
    expect(after.scrollY).toBe(120);
    await expect(page.getByRole("button", { name: "Aus Lieblingsalben entfernen" })).toBeVisible();

    // Leave the library as it was (the other checks count what the start page shows).
    await page.request.delete(`/api/v1/favorites/album/${album}`, { headers: { "X-Requested-With": "audium" } });
  });
}

test("a page opened during a long gap shows what it showed before", async ({ page }) => {
  test.setTimeout(120_000);
  const album = await anAlbum(page);
  await ready(page, `albums/${album}`, "main .row .title");
  const title = await page.locator("main h1").textContent();
  await page.getByRole("link", { name: "Bibliothek" }).first().click();
  await expect(page.locator("a[href*='albums/']").first()).toBeVisible();
  await page.route("**/api/**", (route) => route.abort("internetdisconnected"));
  await page.goBack(); // the app's own navigation, no page load
  await expect(page.locator(notice)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("main h1")).toHaveText(title!, { timeout: 15_000 });
  await page.unroute("**/api/**");
  await expect(page.locator(notice)).toBeHidden({ timeout: 15_000 });
});
