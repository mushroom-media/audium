// The first start of the app: the server address and the account of the test server, then the
// start page, without a console error from the first line of the page on.
import { consoleErrors, expect, login, test } from "./app";

test("start, log in, the start page loads without console errors", async ({ device, app: { page } }) => {
  // the login of the app: with the field for the server's address
  await expect(page.getByLabel("Server")).toBeVisible();
  await login(page);
  await expect(page.locator("header.top .top-logo")).toBeVisible();
  await expect(page.locator("nav.tabs a[aria-current=page]")).toHaveText("Start");
  // the start page's rows come from the server: their covers and titles are there
  await expect(page.locator("main a[href*='/albums/']").first()).toBeVisible();
  expect(consoleErrors(device), "console errors").toEqual([]);
});
