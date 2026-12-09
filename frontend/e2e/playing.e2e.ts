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

// Android ends a paused app, the desktop app restarts for an update only while paused, a tab is
// reloaded: the paused track stays the playing row of its list, also when the queue was shuffled.
test("a paused track stays highlighted in its list after a reload, also shuffled", async ({ page }) => {
  const albums = await apiJson<{ items: { id: number }[] }>(page, "/albums?limit=1");
  await ready(page, `albums/${albums.items[0].id}`, "main .row .title");
  const rows = page.locator("main .row");
  const row = rows.nth(Math.min(4, (await rows.count()) - 1)); // not the first: shuffled, the current track is saved first
  await row.locator("button.num").click();
  await expect(row).toHaveClass(/\bactive\b/);
  const shuffle = page.locator("footer.bar").getByRole("button", { name: "Zufallswiedergabe", exact: true });
  if ((await shuffle.getAttribute("aria-pressed")) !== "true") await shuffle.click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}")?.shuffle ?? false)).toBe(true);

  await page.reload();
  await expect(page.locator("main .row .title").first()).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveClass(/\bactive\b/);
  await expect(row).not.toHaveClass(/\belsewhere\b/);
  await expect(row.locator(".eq")).toHaveCount(0);
  await expect(page.locator("main .row.active")).toHaveCount(1);
});
