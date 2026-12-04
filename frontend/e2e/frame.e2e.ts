// The app itself (the document) never scrolls: only the areas made for it do (the page, lists, the
// queue). In the desktop app a scrollbar for the whole window moved the title bar, the window
// buttons and the player away. Checked with and without the app's own title bar strip
// (--frame-top, set by WindowFrame.svelte in the app), right from the first paint, after opening
// and closing "now playing", and at Windows' 125 % and 150 % scaling.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

/** Records, from the very first paint on, by how many pixels the document was ever taller than
 * the window, and whether it could be scrolled at all. */
function watchOverflow(page: Page, frameTop: number | null) {
  return page.addInitScript((top) => {
    const w = window as unknown as { __overflow: number };
    w.__overflow = 0;
    let framed = false;
    const check = () => {
      const root = document.documentElement;
      if (root && top !== null && !framed) {
        // What WindowFrame.svelte does in the app: room for the title bar strip.
        root.style.setProperty("--frame-top", `${top}px`);
        root.classList.add("own-frame");
        framed = true;
      }
      if (root && document.body) {
        w.__overflow = Math.max(w.__overflow, root.scrollHeight - root.clientHeight, document.body.scrollHeight - root.clientHeight);
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }, frameTop);
}

async function overflow(page: Page) {
  // Also try to scroll it: a document that cannot overflow cannot move either.
  await page.evaluate(() => window.scrollTo(0, 10_000));
  return page.evaluate(() => {
    const w = window as unknown as { __overflow: number };
    return { most: w.__overflow, now: document.documentElement.scrollHeight - document.documentElement.clientHeight, scrolled: window.scrollY };
  });
}

// null: the web player (no own frame); 0: the app's top bar is the title bar; 32: the strip above
// the page (start screen, phone layout, "now playing").
for (const frameTop of [null, 0, 32]) {
  for (const scale of [1, 1.25, 1.5]) {
    test.describe(`${frameTop === null ? "web" : `app, title bar ${frameTop} px`}, scaling ${scale * 100} %`, () => {
      test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: scale });

      test("the document never scrolls, from the start and around 'now playing'", async ({ page }) => {
        await watchOverflow(page, frameTop);
        const albums = await apiJson<{ items: { id: number }[] }>(page, "/albums?limit=1");
        await ready(page, `albums/${albums.items[0].id}`, "main .row .title");
        expect(await overflow(page)).toEqual({ most: 0, now: 0, scrolled: 0 });

        await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
        await page.getByRole("button", { name: "Jetzt läuft öffnen" }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        expect(await overflow(page)).toEqual({ most: 0, now: 0, scrolled: 0 });
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toBeHidden();
        expect(await overflow(page)).toEqual({ most: 0, now: 0, scrolled: 0 });

        // resizing the window (maximize / restore)
        await page.setViewportSize({ width: 1920, height: 1040 });
        await page.setViewportSize({ width: 1001, height: 601 });
        expect(await overflow(page)).toEqual({ most: 0, now: 0, scrolled: 0 });
      });
    });
  }
}

// What happened in the app: something a few pixels taller than the window (100dvh rounded up at
// 125 %, or the first layout before the window had its size). The window must still not scroll.
test("app: a few pixels too tall still do not scroll the window", async ({ page }) => {
  await watchOverflow(page, 0);
  await ready(page, "./", ".page h1");
  await page.evaluate(() => {
    const extra = document.createElement("div");
    extra.style.height = "6px";
    document.getElementById("app")!.append(extra);
  });
  await page.evaluate(() => window.scrollTo(0, 10_000));
  await page.mouse.wheel(0, 500);
  expect(await page.evaluate(() => [window.scrollY, document.scrollingElement!.scrollTop])).toEqual([0, 0]);
  await expect(page.locator("footer.bar")).toBeInViewport({ ratio: 1 });
});

test.describe("app, logged out", () => {
  test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 800, height: 300 } });

  test("a login form taller than the window can be scrolled to its button", async ({ page }) => {
    await watchOverflow(page, 32);
    await page.goto("./");
    const button = page.getByRole("button", { name: "Anmelden" });
    await expect(button).toBeAttached();
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0); // the form scrolled, not the window
  });
});
