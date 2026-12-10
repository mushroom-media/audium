// A finger swipe to the left on a track row puts the track into the queue (ticket "Android:
// Wischen nach links legt Titel in die Warteschlange"). In the WebView a touch screen can report
// itself as able to hover, which the web test can only imitate; here it is Android's own touch.
import { expect, go, login, swipe, test } from "./app";

test("a swipe to the left puts the track into the queue", async ({ device, app: { page } }) => {
  await login(page);
  await go(page, "/library?tab=tracks");
  const row = page.locator("[role=listitem] .row").first();
  await expect(row.locator(".title")).toBeVisible();
  await swipe(device, row, -200);
  await expect(page.locator(".toast", { hasText: "Zur Warteschlange hinzugefügt" })).toBeVisible();
});
