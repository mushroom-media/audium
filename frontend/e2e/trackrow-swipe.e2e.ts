// A swipe to the left on a track row puts the track into the queue: the row follows the finger,
// the queue icon shows, a short vibration at the threshold, then "Zur Warteschlange hinzugefügt".
// Not only where the browser says `(hover: none)`: the Android app's WebView (Samsung phones,
// display scaling) can report a touch screen as able to hover. It goes by the finger itself.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

const firstRow = (page: Page) => page.locator("[role=listitem] .row").first();
const added = (page: Page) => page.locator(".toast", { hasText: "Zur Warteschlange hinzugefügt" });

/** A finger through Chromium's real input pipeline: touch-action, scrolling and pointercancel as on a phone. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  const at = (i: number) => [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function rowMiddle(page: Page) {
  const box = (await firstRow(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** navigator.vibrate, recorded instead of felt. */
async function recordVibrations(page: Page) {
  await page.addInitScript(() => {
    const calls: unknown[] = [];
    (window as unknown as { vibrations: unknown[] }).vibrations = calls;
    Object.defineProperty(Navigator.prototype, "vibrate", { configurable: true, value: (p: unknown) => (calls.push(p), true) });
  });
}
/** The toast shows in the same frame as the end of the swipe: one frame later is enough to know there is none.
 * Then count once: `toHaveCount(0)` retries until a wrong toast has gone again (2.6 s) and passes. */
const nextFrame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
const vibrations = (page: Page) => page.evaluate(() => (window as unknown as { vibrations: unknown[] }).vibrations.length);

// The second: Chromium without touch emulation says `(hover: hover)`, as such a WebView does, and
// the touches sent through CDP still arrive as touch pointers.
for (const [name, touchScreen, hoverNone] of [
  ["on a phone", true, true],
  ["on a touch screen that reports hover (Android WebView)", false, false],
] as const) {
  test.describe(name, () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: touchScreen, isMobile: touchScreen });

    test("a swipe to the left puts the track into the queue", async ({ page }) => {
      await recordVibrations(page);
      await ready(page, "library?tab=tracks", "[role=listitem] .title");
      expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(hoverNone);
      const { x, y } = await rowMiddle(page);
      await drag(page, { x, y }, { x: x - 200, y });
      await expect(added(page)).toBeVisible();
      expect(await vibrations(page)).toBeGreaterThan(0);
    });

    // A slow phone may send a single move for a long swipe: where the finger is lifted counts.
    for (const [what, liftedAt, queued] of [
      ["a far lift after a single short move puts the track into the queue", -215, true],
      ["a lift back near the start after a far move puts nothing into the queue", -15, false],
    ] as const) {
      test(what, async ({ page }) => {
        await ready(page, "library?tab=tracks", "[role=listitem] .title");
        const { x, y } = await rowMiddle(page);
        const moves = queued ? [-15] : [-15, -215];
        await firstRow(page).evaluate(
          (row, { x, y, moves, liftedAt }) => {
            const send = (type: string, dx: number) =>
              row.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x + dx, clientY: y }));
            send("pointerdown", 0);
            for (const dx of moves) send("pointermove", dx);
            send("pointerup", liftedAt);
          },
          { x, y, moves, liftedAt },
        );
        await nextFrame(page);
        // Counted once, not with toHaveCount(0): that waits until a wrong toast has gone again.
        expect(await added(page).count()).toBe(queued ? 1 : 0);
      });
    }

    test("a swipe the system takes over (its back gesture) puts nothing into the queue", async ({ page }) => {
      await ready(page, "library?tab=tracks", "[role=listitem] .title");
      const { x, y } = await rowMiddle(page);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 12; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - i * 16, y }] });
      // Past the threshold already: the row moved and shows the queue icon.
      await expect(page.locator(".to-queue.past")).toBeVisible();
      await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await cdp.detach();
      await nextFrame(page);
      expect(await added(page).count()).toBe(0);
      await expect(page.locator(".to-queue.past")).toHaveCount(0);
    });

    test("scrolling up and down does not swipe", async ({ page }) => {
      await ready(page, "library?tab=tracks", "[role=listitem] .title");
      const scroller = page
        .locator(".scroller")
        .filter({ has: page.locator("[role=listitem]") })
        .first();
      const before = await scroller.evaluate((el) => el.scrollTop);
      const { x, y } = await rowMiddle(page);
      // A little sideways, mostly up: scrolling.
      await drag(page, { x, y: y + 300 }, { x: x - 40, y: y - 100 });
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
      await nextFrame(page); // a toast would show at once
      expect(await added(page).count()).toBe(0);
    });
  });
}

test("with a mouse a drag does not put the track into the queue", async ({ page }) => {
  await ready(page, "library?tab=tracks", "[role=listitem] .title");
  const { x, y } = await rowMiddle(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 300, y, { steps: 12 });
  await page.mouse.up();
  await nextFrame(page);
  expect(await added(page).count()).toBe(0);
});
