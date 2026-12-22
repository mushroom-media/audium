// The head of a playlist's page has play, shuffle and "…" only, for one's own playlists and the
// ones audium makes alike: everything else is in the menu.
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

async function openMore(page: Page) {
  await page
    .locator("main .hero")
    .getByRole("button", { name: /^Mehr zu / })
    .click();
  return page.getByRole("menu");
}

test("sharing, editing, description and deleting are in one's own playlist's menu", async ({ page }) => {
  const lists = await apiJson<{ id: number; name: string }[]>(page, "/playlists");
  const own = lists.find((p) => p.name === "Perf 2000")!;
  await ready(page, `playlists/${own.id}`, "[role=listitem] .title");
  await expect(page.locator("main .hero .actions").getByRole("button", { name: /Teilen|Bearbeiten|Beschreibung|Löschen/ })).toHaveCount(0);

  const menu = await openMore(page);
  for (const name of ["Teilen", "Bearbeiten", "Beschreibung", "Löschen"]) await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  await scan(page, "desktop-playlist-menu");
  await menu.getByRole("menuitem", { name: "Beschreibung" }).click();
  await expect(page.getByRole("dialog", { name: "Beschreibung" })).toBeVisible();
});

test("what an admin manages of a mix is in its menu", async ({ page }) => {
  const autos = await apiJson<{ id: number; track_count: number }[]>(page, "/autoplaylists");
  const auto = autos.find((a) => a.track_count > 0)!;
  await ready(page, `discover/${auto.id}`, "main .row .title");
  // Play, shuffle, save to the library and "…".
  await expect(page.locator("main .hero .actions button")).toHaveCount(4);

  const menu = await openMore(page);
  for (const name of ["Zugriff", "Umbenennen", "Entfernte Titel"]) await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  await scan(page, "desktop-auto-menu");
  await menu.getByRole("menuitem", { name: "Zugriff" }).click();
  await expect(page.getByRole("dialog", { name: /^Wer sieht / })).toBeVisible();
});
