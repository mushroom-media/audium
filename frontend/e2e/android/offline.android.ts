// Offline in the app: the network off (airplane mode, the server out of reach). The notice shows,
// the library answers from the downloads, and when the network is back the notice goes and
// "Wieder verbunden" says so (lib/link.svelte.ts, lib/offlineMode.svelte.ts).
import { downloadAlbum, expect, go, login, offline, online, test } from "./app";

test("offline: the notice shows, the library shows what is downloaded; back online it goes", async ({ device, link, app: { page } }) => {
  await login(page);
  const album = await downloadAlbum(page);
  await go(page, "/library?tab=albums");
  await expect(page.locator("main a.card").nth(1)).toBeVisible(); // online: the whole library

  offline(device, link);
  const notice = page.locator("p.offline[role=status]");
  await expect(notice).toHaveText("Du bist offline – es werden nur heruntergeladene Titel angezeigt.");
  // only the album that is downloaded whole (ticket "Offline-Bibliothek: zuerst nur komplett
  // heruntergeladene Alben")
  await go(page, "/library?tab=albums");
  await expect(page.locator("main a.card")).toHaveCount(1);
  await expect(page.locator("main a.card")).toHaveAttribute("title", album);

  online(device, link);
  await expect(page.locator(".toast", { hasText: "Wieder verbunden" })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.locator("main a.card").nth(1)).toBeVisible();
});
