// The app draws edge to edge, under the phone's status bar (clock, battery). The top bar has to
// start below it, or settings and search cannot be tapped (ticket "Android: Kopfzeile liegt hinter
// der Statusleiste"). The web test (e2e/statusbar.e2e.ts) simulates the bar; here it is Android's
// own, and the taps are a finger's.
import { expect, login, statusBarHeight, tap, test } from "./app";

test("the top bar starts below the status bar; settings and search take a tap", async ({ device, app: { page } }) => {
  await login(page);
  const ratio = await page.evaluate(() => devicePixelRatio);

  const header = page.locator("header.top");
  await expect(header).toBeVisible();

  // The page learns the system's insets from the WebView, which hands them over a moment after the
  // first layout (and again when the system relaunches or resizes the window); until then the top
  // bar can sit at another height than the status bar. So wait for the state this test is about:
  // the status bar as the system reports it now and the top bar exactly below it. Both are read
  // anew at every attempt. The expected value is not loosened: the test fails if the two do not
  // meet in time. `seen` is what each side reported last, for the failure message.
  let seen = "nothing";
  await expect
    .poll(
      async () => {
        const bar = (await statusBarHeight(device)) / ratio;
        const y = (await header.boundingBox())!.y;
        const inset = await page.evaluate(() => {
          const probe = document.createElement("div");
          probe.style.cssText = "position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top, 0px)";
          document.body.append(probe);
          const px = parseFloat(getComputedStyle(probe).paddingTop);
          probe.remove();
          return px;
        });
        seen = `status bar ${bar}, safe-area-inset-top ${inset}, top bar y ${y} (CSS px)`;
        return bar > 0 && Math.abs(y - bar) < 0.5;
      },
      { message: "the top bar starts exactly below the status bar", timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toBe(true)
    .catch((e) => {
      throw new Error(`${e instanceof Error ? e.message : e}\nLast seen: ${seen}`);
    });
  const statusBar = (await statusBarHeight(device)) / ratio;
  expect(statusBar, "the status bar has a height").toBeGreaterThan(0);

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
