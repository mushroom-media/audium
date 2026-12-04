// Saving an auto-playlist subscribes to it: the button turns into "Gespeichert", the sidebar lists
// it with its mark, and a second click ends it. No copy is made.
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
  const save = page.locator("main").getByRole("button", { name: "Als Playlist speichern" });
  await save.click();
  const saved = page.locator("main").getByRole("button", { name: "Gespeichert" });
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  const side = page.locator("nav.side").getByRole("link", { name: auto.name });
  await expect(side).toBeVisible();
  await expect(side.getByRole("img", { name: "gespeicherter Mix von audium" })).toBeVisible();
  expect(await apiJson<unknown[]>(page, "/playlists")).toEqual(before); // no copy
  await scan(page, "desktop-auto-saved", "main");

  await saved.click();
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await expect(side).toHaveCount(0);
});
