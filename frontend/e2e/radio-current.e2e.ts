// Radio from the song that plays: "Abspielen" on its station keeps the song and the queue becomes
// the station; another track of the station starts anew. That the audio is not loaded again is
// checked in player.radio.test.ts: the synthetic library has no audio files, so here the browser
// keeps trying the failing stream on its own and the stream requests say nothing.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}"));

test("the station of the song that plays keeps it, another track of it starts anew", async ({ page }) => {
  const albums = await apiJson<{ items: { id: number; track_count: number }[] }>(page, "/albums?limit=50");
  const album = albums.items.find((a) => a.track_count >= 3)!.id;
  await ready(page, `albums/${album}`, "main .row .title");
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  const first = await apiJson<{ tracks: { id: number }[] }>(page, `/albums/${album}`);
  const song = first.tracks[0].id;

  await ready(page, `radio/track/${song}`, "[role=listitem] .row .title");
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await expect.poll(async () => (await saved(page)).source?.ref).toBe(`radio:track:${song}`);
  const state = await saved(page);
  expect(state.radio).toBe(true);
  expect(state.tracks[state.pos].id).toBe(song);

  // another track of the station: it becomes the current one
  const other = state.tracks[state.pos + 1].id;
  await page.locator("[role=listitem] .row").nth(1).locator("button.num").click();
  await expect
    .poll(async () => {
      const s = await saved(page);
      return s.tracks[s.pos].id;
    })
    .toBe(other);
});
