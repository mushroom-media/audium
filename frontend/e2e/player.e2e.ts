// How the player's buttons behave on the pages. The synthetic library has no audio files, so
// playback itself fails; what is checked is the queue: which track is current and its modes.
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

const barTitle = (page: Page) => page.locator("footer.bar .slide:not([inert]) .title");

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

async function twoAlbums(page: Page): Promise<number[]> {
  const albums = await apiJson<{ items: { id: number; track_count: number }[] }>(page, "/albums?limit=50");
  return albums.items.filter((a) => a.track_count >= 4).slice(0, 2).map((a) => a.id);
}

test.describe("shuffle button on an album page", () => {
  test("while the album is in the queue it only switches shuffle, the track stays", async ({ page }) => {
    const [album] = await twoAlbums(page);
    await ready(page, `albums/${album}`, "main .row .title");
    const shuffle = page.locator("main").getByRole("button", { name: "Zufällig abspielen", exact: true });
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");

    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    const first = (await page.locator("main .row .title").first().textContent())!.trim();
    await expect(barTitle(page)).toHaveText(first);

    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-pressed", "true");
    await expect(barTitle(page)).toHaveText(first);
    // the player bar shows the same mode
    await expect(page.locator("footer.bar").getByRole("button", { name: "Zufallswiedergabe", exact: true })).toHaveAttribute("aria-pressed", "true");
    // the page's controls only: the bar shows "playback failed" here (no audio files)
    await scan(page, "desktop-album-shuffle-on", "main");

    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");
    await expect(barTitle(page)).toHaveText(first);
  });

  test("on an album that is not playing it starts that album shuffled", async ({ page }) => {
    const [playing, other] = await twoAlbums(page);
    await ready(page, `albums/${playing}`, "main .row .title");
    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    await expect(barTitle(page)).not.toBeEmpty();

    await ready(page, `albums/${other}`, "main .row .title");
    const titles = (await page.locator("main .row .title").allTextContents()).map((s) => s.trim());
    const shuffle = page.locator("main").getByRole("button", { name: "Zufällig abspielen", exact: true });
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");
    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-pressed", "true");
    expect(titles).toContain((await barTitle(page).textContent())!.trim());
  });
});
