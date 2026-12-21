// The app draws edge to edge, under the phone's status bar (clock, battery) and camera cutout.
// The top bar has to start below both, or settings and search cannot be tapped (ticket "Android:
// Kopfzeile liegt hinter der Statusleiste"). The web test (e2e/statusbar.e2e.ts) simulates the
// bar; here it is Android's own, and the taps are a finger's.
import { expect, login, screenTop, tap, test } from "./app";
import { covered } from "./insets";

test("the top bar starts below the status bar and the cutout; settings and search take a tap", async ({ device, app: { page } }) => {
  await login(page);
  const ratio = await page.evaluate(() => devicePixelRatio);

  const header = page.locator("header.top");
  await expect(header).toBeVisible();

  // Both are asked from Android: on the emulator the cutout is sometimes higher than the status
  // bar (insets.ts). The page learns the insets from the WebView, which hands them over a moment
  // after the first layout (and again when the system relaunches or resizes the window). So wait
  // for the state this test is about: the top bar exactly below what the system covers now. Both
  // are read anew at every attempt, and the test fails if they do not meet in time. `seen` is what
  // each side reported last, for the failure message.
  let seen = "nothing";
  let below = 0;
  await expect
    .poll(
      async () => {
        const insets = await screenTop(device);
        below = covered(insets) / ratio;
        const y = (await header.boundingBox())!.y;
        const inset = await page.evaluate(() => {
          const probe = document.createElement("div");
          probe.style.cssText = "position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top, 0px)";
          document.body.append(probe);
          const px = parseFloat(getComputedStyle(probe).paddingTop);
          probe.remove();
          return px;
        });
        seen = `status bar ${insets.statusBar / ratio}, cutout ${insets.cutout / ratio}, safe-area-inset-top ${inset}, top bar y ${y} (CSS px)`;
        return insets.statusBar > 0 && Math.abs(y - below) < 0.5;
      },
      { message: "the top bar starts exactly below the status bar and the cutout", timeout: 30_000, intervals: [250, 500, 1000] },
    )
    .toBe(true)
    .catch((e) => {
      throw new Error(`${e instanceof Error ? e.message : e}\nLast seen: ${seen}`);
    });

  // Settings: the button in the profile's top bar
  await tap(device, page.locator("nav.tabs a", { hasText: "Profil" }));
  const settings = header.getByRole("link", { name: "Einstellungen" });
  await expect(settings).toBeVisible();
  expect((await settings.boundingBox())!.y).toBeGreaterThanOrEqual(below);
  await tap(device, settings);
  await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/settings");

  // Search: it is part of the tab Entdecken (its field leads to the search page); there the field
  // sits in the top bar (last: the keyboard it opens covers the tabs)
  await tap(device, page.locator("nav.tabs a", { hasText: "Entdecken" }));
  await tap(device, page.locator("a.search-entry"));
  const search = header.locator("input[type=search]");
  await expect(search).toBeVisible();
  expect((await search.boundingBox())!.y).toBeGreaterThanOrEqual(below);
  await tap(device, search);
  await expect(search).toBeFocused();
});
