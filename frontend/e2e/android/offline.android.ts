// Offline in the app: the network off (airplane mode, the server out of reach). The notice shows
// and goes again, the library answers from the downloads, and when the network is back
// "Wieder verbunden" says so (lib/linkNotice.svelte.ts, lib/offlineMode.svelte.ts).
import { downloadAlbum, expect, go, login, offline, online, tap, test } from "./app";

test("offline: the notice shows, the library shows what is downloaded; back online it goes", async ({ device, link, app: { page } }) => {
  await login(page);
  const album = await downloadAlbum(page);
  await go(page, "/library?tab=albums");
  await expect(page.locator("main a.card").nth(1)).toBeVisible(); // online: the whole library

  offline(device, link);
  const notice = page.locator(".link-note.offline");
  await expect(notice).toContainText("Du bist offline – es werden nur heruntergeladene Titel angezeigt und gespielt.");
  // it goes by itself; a mark stays while the app is offline
  await expect(notice).toHaveCount(0);
  await expect(page.locator(".link-mark")).toBeVisible();
  // only the album that is downloaded whole (ticket "Offline-Bibliothek: zuerst nur komplett
  // heruntergeladene Alben")
  await go(page, "/library?tab=albums");
  await expect(page.locator("main a.card")).toHaveCount(1);
  await expect(page.locator("main a.card")).toHaveAttribute("title", album);

  online(device, link);
  const back = page.locator(".link-note.back");
  await expect(back).toContainText("Wieder verbunden");
  await expect(page.locator(".link-mark")).toHaveCount(0);
  await tap(device, back); // tapped away with a finger
  await expect(back).toHaveCount(0);
  await expect(page.locator("main a.card").nth(1)).toBeVisible();
});
