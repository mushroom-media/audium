// Saving an auto-playlist subscribes to it (in its "…" menu): the sidebar lists it with its mark,
// the menu then offers to end it, which does. No copy is made.
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

test("save an auto-playlist as a subscription and stop saving it", async ({ page }) => {
  const autos = await apiJson<{ id: number; name: string; track_count: number }[]>(page, "/autoplaylists");
  const auto = autos.find((a) => a.track_count > 0)!;
  const before = await apiJson<unknown[]>(page, "/playlists");

  await ready(page, `discover/${auto.id}`, "main .row .title");
  const more = page.locator("main .hero").getByRole("button", { name: /^Mehr zu / });
  const entry = (name: string) => page.getByRole("menu").getByRole("menuitem", { name });
  await more.click();
  await entry("Als Playlist speichern").click();
  const side = page.locator("nav.side").getByRole("link", { name: auto.name });
  await expect(side).toBeVisible();
  await expect(side.getByRole("img", { name: "gespeicherter Mix von audium" })).toBeVisible();
  expect(await apiJson<unknown[]>(page, "/playlists")).toEqual(before); // no copy
  await scan(page, "desktop-auto-saved", "main");

  await more.click();
  await entry("Nicht mehr speichern").click();
  await expect(side).toHaveCount(0);
  await more.click();
  await expect(entry("Als Playlist speichern")).toBeVisible();
});
