// The card for fetching missing album covers under Einstellungen > Schnittstellen: axe without violations while a run
// is going on and with the result list after it, the progress bar with a name and a status message for screen readers,
// and the result not told by colour alone. The server's answers are fixed, so the numbers never vary; the real lookup
// at MusicBrainz is tested in backend/tests/test_album_cover_scan.py.
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

const API = { "X-Requested-With": "audium" };

const progress = (over: object) => ({
  on: true,
  auto: false,
  running: false,
  missing: 42,
  pending: 0,
  total: 0,
  checked: 0,
  found: 0,
  none: 0,
  error: 0,
  ...over,
});

const missing = {
  total: 3,
  items: [
    { id: 1, title: "Album A", artist: "Band", status: "none", reason: "ambiguous", locked: false },
    { id: 2, title: "Album B", artist: "Band", status: "error", reason: null, locked: false },
    { id: 3, title: "Album C", artist: "Band", status: "none", reason: "no_image", locked: true },
  ],
};

async function open(page: Page, state: object) {
  await page.route("**/api/v1/admin/album-covers", (route) => route.fulfill({ json: progress(state) }));
  await page.route("**/api/v1/admin/album-covers/missing*", (route) => route.fulfill({ json: missing }));
  await page.request.patch("/api/v1/admin/settings", { headers: API, data: { album_covers_online: "on" } });
  await ready(page, "settings/interfaces", "text=Fehlende Albumcover aus dem Netz holen");
}

test.afterEach(async ({ page }) => {
  await page.request.patch("/api/v1/admin/settings", { headers: API, data: { album_covers_online: "off" } });
});

test.describe("album cover scan card", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a run in progress: progress bar with name and a status line", async ({ page }) => {
    await open(page, { running: true, pending: 1070, total: 1310, checked: 240, found: 198, none: 31, error: 11 });
    const bar = page.getByRole("progressbar", { name: "Albumcover jetzt suchen" });
    await expect(bar).toHaveAttribute("aria-valuenow", "18");
    await expect(page.locator("small.line")).toHaveText(/240 von 1\.?310 Alben geprüft · 198 gefunden · 31 kein sicherer Treffer · 11 Fehler/);
    await expect(page.locator("small.line")).toHaveAttribute("role", "status");
    await expect(page.getByRole("button", { name: "Abbrechen" })).toBeEnabled();
    await scan(page, "desktop-settings-album-covers-running", "main");
  });

  test("after a run: the list of albums without a cover says why, in words", async ({ page }) => {
    await open(page, { total: 1310, checked: 1310, found: 1268, none: 31, error: 11 });
    await expect(page.getByRole("heading", { name: "Ohne Cover (3)" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Album A" })).toBeVisible();
    await expect(page.getByText("Kein sicherer Treffer: mehrdeutig")).toBeVisible();
    await expect(page.getByText("Fehler, wird wiederholt")).toBeVisible();
    await expect(page.getByText("Cover entfernt, wird nicht mehr gesucht")).toBeVisible();
    await scan(page, "desktop-settings-album-covers-result", "main");
  });
});
