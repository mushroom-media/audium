// The app draws edge to edge, under the phone's status bar (clock, battery). The top bar has to
// start below it, or settings and search cannot be tapped (ticket "Android: Kopfzeile liegt hinter
// der Statusleiste"). The web test (e2e/statusbar.e2e.ts) simulates the bar; here it is Android's
// own, and the taps are a finger's.
import { expect, login, statusBarHeight, tap, test } from "./app";

test("the top bar starts below the status bar; settings and search take a tap", async ({ device, app: { page } }) => {
  await login(page);
  const ratio = await page.evaluate(() => devicePixelRatio);
  const statusBar = (await statusBarHeight(device)) / ratio;
  expect(statusBar, "the status bar has a height").toBeGreaterThan(0);

  const header = page.locator("header.top");
  await expect(header).toBeVisible();
  expect((await header.boundingBox())!.y, "top bar below the status bar").toBeCloseTo(statusBar, 0);

  // Settings: the button in the profile's top bar
  await tap(device, page.locator("nav.tabs a", { hasText: "Profil" }));
  const settings = header.getByRole("link", { name: "Einstellungen" });
  await expect(settings).toBeVisible();
  expect((await settings.boundingBox())!.y).toBeGreaterThanOrEqual(statusBar);
  await tap(device, settings);
  await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/settings");

  // Search: its tab, then the field in the top bar (last: the keyboard it opens covers the tabs)
  await tap(device, page.locator("nav.tabs a", { hasText: "Suche" }));
  const search = header.locator("input[type=search]");
  await expect(search).toBeVisible();
  expect((await search.boundingBox())!.y).toBeGreaterThanOrEqual(statusBar);
  await tap(device, search);
  await expect(search).toBeFocused();
});
