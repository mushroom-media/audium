// The "playing" animation belongs to the list the queue was started from. Another list with the
// same track only highlights its number, and a click there starts the track anew from that list.
// (The synthetic library has no audio files: the rows' state is checked, not the sound.)
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

test("a track from a playlist is only highlighted on its album, and a click there plays it from the album", async ({ page }) => {
  const lists = await apiJson<{ id: number; name: string }[]>(page, "/playlists");
  const playlist = lists.find((p) => p.name === "Perf 2000")!.id;
  const items = await apiJson<{ items: { track: { id: number; title: string; album_id: number } }[] }>(page, `/playlists/${playlist}/items?limit=1`);
  const first = items.items[0].track;

  await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
  await page.locator("[role=listitem] .row").first().locator("button.num").click();
  await expect(page.locator("[role=listitem] .row").first()).toHaveClass(/\bactive\b/);

  await ready(page, `albums/${first.album_id}`, "main .row .title");
  const row = page.locator("main .row", { has: page.locator(".title", { hasText: first.title }) }).first();
  await expect(row).toHaveClass(/\belsewhere\b/);
  await expect(row).not.toHaveClass(/\bactive\b/);
  await expect(row.locator(".eq")).toHaveCount(0);
  const num = row.locator("button.num");
  await expect(num).toHaveAttribute("aria-label", new RegExp(`${first.title} abspielen$`));

  await num.click();
  await expect(row).toHaveClass(/\bactive\b/);
  await expect(row).not.toHaveClass(/\belsewhere\b/);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}")?.source?.ref ?? null)).toBe(`album:${first.album_id}`);
});
