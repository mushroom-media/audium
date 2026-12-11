// The page reloaded while the playback service plays on (ticket "App: runCallback-Fehler nach
// Neuladen des WebViews"). The service's events then have to reach the new page, and nothing may
// go to the page that is gone: Tauri's plugin listeners outlived it, and each event for them
// logged "Couldn't find callback id" (or, while the new page was not set up yet, a TypeError on
// `runCallback`).
import { type Page } from "@playwright/test";
import { consoleLines, expect, go, login, test } from "./app";

const bar = (page: Page) => page.locator("footer.bar");
const barTitle = (page: Page) => bar(page).locator(".slide:not([inert]) .title");
const MARK = "e2e: the reload is checked";

test("after a reload the service's events reach the new page, without console warnings or errors", async ({ device, app: { page } }) => {
  await login(page);
  // An album of the test library: ten tracks of a second each, so the service moves on by itself.
  await go(page, "/library?tab=albums");
  await page.locator("main a.card").first().click();
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await expect(bar(page).getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await go(page, "/");
  await page.reload();
  await expect(page.locator("nav.tabs a").first()).toBeVisible();

  // The new page follows the service: its track in the bar changes twice. The first change may be
  // the page taking over what the service plays (the queue it saved can be a track behind), the
  // second is an event of the service ("advanced"). Each event went to the old page's listeners
  // before the new page's.
  const seen: string[] = [];
  await expect
    .poll(
      async () => {
        const title = await barTitle(page).textContent({ timeout: 1000 }).catch(() => null);
        if (title && title !== seen.at(-1)) seen.push(title);
        return seen.length;
      },
      { message: "tracks the bar showed after the reload", timeout: 60_000, intervals: [100] },
    )
    .toBeGreaterThanOrEqual(3);

  // Everything the page logged so far is in Android's log once this line is.
  await page.evaluate((mark) => console.warn(mark), MARK);
  await expect.poll(() => consoleLines(device, "W").some((l) => l.includes(MARK))).toBe(true);
  expect(
    consoleLines(device, "W").filter((l) => !l.includes(MARK)),
    "console warnings and errors",
  ).toEqual([]);
});
