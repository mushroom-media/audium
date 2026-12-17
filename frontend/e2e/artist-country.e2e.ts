// An artist's country: the artist page says where the artist comes from, the "…" menu has "Info" with
// the country and why there may be none, and an admin sets or takes back the country by hand. The
// answers of MusicBrainz are made up here (no internet in tests; the server side is tested in
// backend/tests/test_artist_musicbrainz.py); setting by hand runs against the real server.
import { expect, test, type Page } from "@playwright/test";
import { scan } from "./axe";

const API = { "X-Requested-With": "audium" };

async function artistId(page: Page): Promise<number> {
  const res = await page.request.get("/api/v1/artists?limit=1", { headers: API });
  return ((await res.json()) as { items: { id: number }[] }).items[0].id;
}

async function openInfo(page: Page, id: number) {
  await page.goto(`artists/${id}`);
  await expect(page.locator("main h1")).toBeVisible({ timeout: 30_000 });
  await page
    .locator("main .hero")
    .getByRole("button", { name: /^Mehr zu / })
    .click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Info" }).click();
  const dialog = page.getByRole("dialog", { name: /^Info: / });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Herkunftsland" })).toBeVisible();
  return dialog;
}

test.describe("artist country, admin", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("without a country the info says why and how; by hand it is set, shown on the page and taken back", async ({ page }) => {
    const id = await artistId(page);
    await page.request.put(`/api/v1/artists/${id}/country`, { headers: API, data: { country: null } }); // a stopped run may have left one

    let dialog = await openInfo(page, id);
    await expect(dialog).toContainText("Du kannst das Land von Hand setzen.");
    await expect(page.locator("main .hero .stats")).not.toContainText("aus ");
    await scan(page, "desktop-artist-info", "dialog[open]");

    await dialog.getByLabel("Land von Hand setzen").selectOption("SE");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast", { hasText: "Land gespeichert" })).toBeVisible();
    await expect(page.locator("main .hero .stats")).toContainText("aus Schweden");

    dialog = await openInfo(page, id);
    await expect(dialog).toContainText("Schweden");
    await expect(dialog).toContainText("von Hand gesetzt");
    await scan(page, "desktop-artist-info-country", "dialog[open]");
    await dialog.getByRole("button", { name: "Von Hand gesetztes Land entfernen" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("main .hero .stats")).not.toContainText("aus ");
  });
});
