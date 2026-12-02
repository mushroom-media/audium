// The top of the page edge to edge, as in the Android app and installed web apps: the page is
// drawn under the phone's status bar, so nothing of audium may be left behind the clock.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

/** The phone's status bar and gesture bar, as the Android app (edge to edge) reports them. */
async function insets(page: Page, top: number, bottom: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom } });
}

test("the start page's logo scrolls away and leaves the status bar clean", async ({ page }) => {
  await insets(page, 32, 40);
  await ready(page, "", "header.top .top-logo");
  const logo = page.locator("header.top .top-logo");
  expect((await logo.boundingBox())!.y).toBeGreaterThanOrEqual(32);
  await page.locator(".page").first().evaluate((el) => el.scrollTo(0, 400));
  // nothing of the bar may be left in the status bar's 32 px
  await expect
    .poll(async () => {
      const box = (await page.locator("header.top").boundingBox())!;
      return box.y + box.height;
    })
    .toBeLessThanOrEqual(0);
});
