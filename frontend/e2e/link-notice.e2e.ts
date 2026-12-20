// The messages about the connection (lib/components/LinkNotice.svelte): the offline notice hides
// itself and can be tapped away, a mark stays, the return is said, a short gap says nothing, and
// neither covers a control. The page's clock is the test's (page.clock): no real waiting.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";
import { NARROW, SCREENS } from "./pages";
import { layout, watchErrors } from "./ui";

const GRACE_MS = 5000; // lib/link.svelte.ts
const SHOWN_MS = 6000; // lib/linkNotice.svelte.ts
const BACK_MS = 4000;
const SAY_MS = 300;

const OFFLINE = "Keine Verbindung zum Server. audium versucht es weiter …";

/** The requests still under way, per page. */
const requests = new WeakMap<Page, ReturnType<typeof watchErrors>>();

/** Stops the page's clock: from here on time only passes when a test says so. Only a little ahead,
 * as the jump runs the timers that are due meanwhile; but far enough that a busy machine does not
 * pass that time before the clock stops ("Cannot fast-forward to the past"). */
async function pause(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10_000);
}

/** What happened to the message, the focus and the requests: for a failure's text. */
const trails = new WeakMap<Page, string[]>();

async function follow(page: Page) {
  const trail: string[] = [];
  trails.set(page, trail);
  page.on("console", (m) => m.text().startsWith("trail ") && trail.push(m.text()));
  page.on("response", (r) => r.url().includes("/api/") && !r.url().includes("/covers/") && trail.push(`answered ${r.status()} ${new URL(r.url()).pathname}`));
  await page.addInitScript(() => {
    let last = "";
    const note = (what: string) => console.log(`trail ${Date.now()} ${what}`);
    new MutationObserver(() => {
      const row = document.querySelector(".link-row")?.textContent?.trim() ?? "no row";
      if (row !== last) note((last = row));
    }).observe(document, { childList: true, subtree: true, characterData: true });
    for (const type of ["focusin", "focusout", "click", "online", "offline"]) addEventListener(type, () => note(type), true);
  });
}

/** Opens a page with its clock in the test's hand. */
async function open(page: Page, path = "./") {
  requests.set(page, watchErrors(page));
  await follow(page);
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await ready(page, path, ".page h1, main h1, [role=listitem] .title");
  await pause(page);
}

/** axe on the message's row. In the page itself (legacy mode): else axe opens a second page, the
 * message loses the focus and may hide while axe still looks. */
async function axe(page: Page): Promise<string[]> {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]);
  const result = await builder.include(".link-row").setLegacyMode().analyze();
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** The server out of reach, as the system reports a lost network. */
async function cut(page: Page) {
  await page.route("**/api/**", (route) => route.abort("internetdisconnected"));
  // An answer still under way would say that the server is there: first all of them arrive.
  await requests.get(page)!.settle();
  requests.get(page)!.stop();
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
}

async function restore(page: Page) {
  await page.unroute("**/api/**");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}

const offline = (page: Page) => page.locator(".link-note.offline");
const back = (page: Page) => page.locator(".link-note.back");
const mark = (page: Page) => page.locator(".link-mark");
const said = (page: Page) => page.locator("div[role=status].sr-only"); // the app-wide one, not a page's own

/** The live region says `text`. Its delay runs on the page's clock, and the app may start it only
 * after the clock was moved: move it on until the text is there. */
async function hears(page: Page, text: string) {
  await expect(async () => {
    await page.clock.runFor(SAY_MS);
    await expect(said(page)).toHaveText(text, { timeout: 100 });
  }).toPass({ timeout: 20_000 });
}

/** Gone long enough for the notice, and its text in the live region. The report of the lost network
 * again while nothing shows: an answer that was on its way when the network went would have
 * cancelled the first. */
async function goOffline(page: Page) {
  await cut(page);
  await expect(async () => {
    // only while nothing shows: more time on the clock would hide the notice again
    if (!(await offline(page).or(mark(page)).count())) {
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.clock.runFor(GRACE_MS + 100);
    }
    await expect(offline(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await hears(page, OFFLINE);
}

/** The message lies between the page and what is below it: it covers neither. */
async function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)?.getBoundingClientRect();
    const row = box(".link-row")!;
    const out: string[] = [];
    if (box("main")!.bottom > row.top + 1) out.push("over the page");
    for (const below of [".player", "nav.tabs"]) {
      const b = box(below);
      if (b && b.height && b.top < row.bottom - 1) out.push(`over ${below}`);
    }
    return out;
  });
}

for (const screen of [...SCREENS, NARROW]) {
  test.describe(`connection messages, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme, reducedMotion: "reduce" });

    // The library on phones has a top bar of its own, so another layout of the shell.
    for (const path of ["./", "library?tab=tracks"]) {
      test(`offline, the mark and back again cover nothing on ${path}`, async ({ page }) => {
        await open(page, path);
        await goOffline(page);
        expect(await layout(page)).toEqual([]);
        expect(await overlaps(page)).toEqual([]);

        // focused it stays, so axe can take its time with the clock running
        await offline(page).focus();
        await page.clock.resume();
        expect(await axe(page)).toEqual([]);
        await pause(page);
        await expect(offline(page), trails.get(page)!.join("\n")).toBeVisible();
        await offline(page).blur();

        await page.clock.runFor(SHOWN_MS);
        await expect(offline(page)).toHaveCount(0);
        await expect(mark(page)).toHaveText("Offline");
        expect(await overlaps(page)).toEqual([]);

        await restore(page);
        await expect(back(page)).toContainText("Wieder verbunden");
        await expect(mark(page)).toHaveCount(0);
        await hears(page, "Wieder verbunden");
        expect(await layout(page)).toEqual([]);
        expect(await overlaps(page)).toEqual([]);
        await page.clock.runFor(BACK_MS);
        await expect(back(page)).toHaveCount(0);
        await hears(page, "");
      });
    }
  });
}

test("a short gap says nothing", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as { __said: boolean };
    w.__said = false;
    new MutationObserver(() => {
      if (document.querySelector(".link-note, .link-mark")) w.__said = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await cut(page);
  await page.clock.runFor(2000);
  const answered = page.waitForResponse("**/api/health");
  await restore(page);
  await answered;
  // The app looks for the server by itself every few seconds. The clock is faked but the network
  // is real: run it in small steps, so an answer on its way arrives before its timeout is due.
  for (let i = 0; i < (GRACE_MS * 2) / 1000; i++) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(150);
  }
  expect(await page.evaluate(() => (window as unknown as { __said: boolean }).__said)).toBe(false);
  await expect(said(page)).toHaveText("");
});

test("both messages are tapped away with the mouse", async ({ page }) => {
  await open(page);
  await goOffline(page);
  await offline(page).click();
  await expect(offline(page)).toHaveCount(0);
  await expect(mark(page)).toBeVisible();
  await restore(page);
  await back(page).click();
  await expect(back(page)).toHaveCount(0);
});

test("both messages are left with the keyboard, the focus goes to the page", async ({ page }) => {
  await open(page);
  await goOffline(page);
  await page.locator("#main").focus();
  await page.keyboard.press("Shift+Tab"); // the notice comes right before the page
  await expect(offline(page)).toBeFocused();
  await page.clock.runFor(SHOWN_MS * 2);
  await expect(offline(page), "gone under the keyboard").toBeVisible();
  await page.keyboard.press("Enter");
  await expect(offline(page)).toHaveCount(0);
  await expect(page.locator("#main")).toBeFocused();
  await restore(page);
  await back(page).focus();
  await page.keyboard.press("Enter");
  await expect(back(page)).toHaveCount(0);
  await expect(page.locator("#main")).toBeFocused();
});

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("both messages are tapped away with a finger", async ({ page }) => {
    await open(page);
    await goOffline(page);
    await offline(page).tap();
    await expect(offline(page)).toHaveCount(0);
    await restore(page);
    await back(page).tap();
    await expect(back(page)).toHaveCount(0);
  });
});
