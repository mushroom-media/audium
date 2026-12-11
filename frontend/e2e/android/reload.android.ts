// The page reloaded while the playback service holds a queue (ticket "App: runCallback-Fehler
// nach Neuladen des WebViews"). The service's events then have to reach the new page, and nothing
// may go to the page that is gone: Tauri's plugin listeners outlived it, and each event for them
// logged "Couldn't find callback id".
//
// The test reloads only while no Tauri command of the old page awaits its answer. An answer that
// arrives during the reload is a race in Tauri itself, not in audium: it lands either in a page
// without `__TAURI_INTERNALS__` yet ("Cannot read properties of undefined (reading
// 'runCallback')") or in the new page, which does not know its callback ("Couldn't find callback
// id"). Ticket "Tauri: Antworten auf Befehle der alten Seite nach Neuladen".
import { type Page } from "@playwright/test";
import { consoleLines, expect, go, login, test } from "./app";

const bar = (page: Page) => page.locator("footer.bar");
const barTitle = (page: Page) => bar(page).locator(".slide:not([inert]) .title");
const barButton = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const MARK = "e2e: the reload is checked";

type Internals = { callbacks: Map<number, unknown>; invoke: (cmd: string) => Promise<unknown> };
type Tracked = Window & { __TAURI_INTERNALS__: Internals; e2ePending?: Set<number> };

/** From now on, the callbacks the page registers with Tauri and that are still waiting: each
 * command adds two (answer, error) and drops both with its answer. Through Tauri's `callbacks`
 * (its map of them, there for debugging). */
async function trackCommands(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Tracked;
    const callbacks = w.__TAURI_INTERNALS__.callbacks;
    const pending = (w.e2ePending = new Set<number>());
    const set = callbacks.set.bind(callbacks);
    const drop = callbacks.delete.bind(callbacks);
    callbacks.set = (id, fn) => (pending.add(id), set(id, fn));
    callbacks.delete = (id) => (pending.delete(id), drop(id));
  });
}

/** A few seconds after its start the app draws the cover designs for the widgets and hands them
 * to the plugin (presetCovers.ts): commands that may have begun before trackCommands could see
 * them. Waits until the device has the designs, so none of them is still under way. */
async function coverDesignsKept(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          (window as unknown as Tracked).__TAURI_INTERNALS__.invoke("plugin:audium|preset_covers_version").then((r) => (r as { version?: string }).version ?? null),
        ),
      { message: "the cover designs for the widgets are on the device", timeout: 60_000 },
    )
    .not.toBeNull();
}

/** Reloads the page as soon as no command waits for its answer. The check and the reload are one
 * task of the page, so no command can start in between. The old page still runs its timers until
 * the new one is there (the player sent its upcoming tracks then, a few ms after the reload began),
 * so from the reload on it sends no command any more. A reload can take the evaluation's answer
 * with it: the next try then finds the new page, which tracks nothing. */
async function reloadWhenQuiet(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const pending = (window as unknown as Tracked).e2ePending;
          if (!pending) return true; // the new page: the reload has happened
          if (pending.size > 0) return false;
          (window as unknown as Tracked).__TAURI_INTERNALS__.invoke = () => new Promise(() => {});
          location.reload();
          return true;
        }),
      { message: "no Tauri command of the old page waits for its answer", timeout: 30_000 },
    )
    .toBe(true);
}

test("after a reload the service's events reach the new page, without console warnings or errors", async ({ device, app: { page } }) => {
  await login(page);
  await coverDesignsKept(page);
  await trackCommands(page);
  // An album of the test library: ten tracks of a second each, so the service moves on by itself.
  await go(page, "/library?tab=albums");
  await page.locator("main a.card").first().click();
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await barButton(page, "Pause").click();
  await expect(barButton(page, "Abspielen")).toBeVisible();

  await go(page, "/");
  await reloadWhenQuiet(page);
  await expect(page.locator("nav.tabs a").first()).toBeVisible();
  await barButton(page, "Abspielen").click();

  // The new page follows the service: its track in the bar changes twice. The first change may be
  // the page taking over what the service holds, the second is an event of the service
  // ("advanced"). Each event went to the old page's listeners before the new page's.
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
