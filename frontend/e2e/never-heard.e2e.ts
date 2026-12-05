// "Noch nie gehört": the card on Entdecken leads to this week's playlist of tracks never played.
// (axe scans the page in a11y.e2e.ts, its load time is in perf.e2e.ts.)
import { expect, test } from "@playwright/test";
import { ready } from "./axe";

test.describe("Noch nie gehört", () => {
  test("the card on Entdecken opens this week's playlist", async ({ page }) => {
    await ready(page, "discover", "h1");
    const card = page.locator("a.weekly");
    await expect(card).toContainText("Noch nie gehört: ");
    await expect(card.locator(".kicker")).toHaveText("Jeden Montag neu");
    await expect(card).toContainText("30 Titel, die du noch nie gehört hast");
    const name = (await card.locator(".weekly-name").textContent())!.trim();

    await card.click();
    await expect(page).toHaveURL(/\/discover\/never-heard$/);
    await expect(page.locator("main h1")).toHaveText(name);
    await expect(page.locator("main .row .title")).toHaveCount(30);
    await expect(page.locator("main").getByRole("button", { name: "Abspielen", exact: true })).toBeEnabled();
    // Every piece of information once: "Jeden Montag neu" on top, the theme in the name only.
    await expect(page.locator("main .kind")).toHaveText("Jeden Montag neu");
    await expect(page.locator("main .desc")).toHaveText("Aus deiner Bibliothek, bisher nie gespielt.");
    await expect(page.locator("main .by")).toHaveText(/^30 Titel, /);
    await expect(page.locator("main .by")).not.toContainText("nächste");
  });

  test("the same playlist on every visit this week", async ({ page }) => {
    const first = await (await page.request.get("/api/v1/discover/never-heard", { headers: { "X-Requested-With": "audium" } })).json();
    await ready(page, "discover/never-heard", "main .row .title");
    const titles = await page.locator("main .row .title").allTextContents();
    expect(titles.map((s) => s.trim())).toEqual(first.tracks.map((t: { title: string }) => t.title));
  });
});
