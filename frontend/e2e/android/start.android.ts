// The first start of the app: the welcome assistant first, then (skipped) the server address and the
// account of the test server, then the start page, without a console error from the first line of
// the page on. The assistant itself: welcome.android.ts.
import { consoleErrors, expect, login, test } from "./app";

test("start, log in, the start page loads without console errors", async ({ device, app: { page } }) => {
  // the very first start opens the welcome assistant, not the sign-in page
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(/Schritt 1 von 3|Step 1 of 3/)).toBeVisible();
  await login(page);
  await expect(page.locator("header.top .top-logo")).toBeVisible();
  await expect(page.locator("nav.tabs a[aria-current=page]")).toHaveText("Start");
  // the start page's rows come from the server: their covers and titles are there
  await expect(page.locator("main a[href*='/albums/']").first()).toBeVisible();
  expect(consoleErrors(device), "console errors").toEqual([]);
});
