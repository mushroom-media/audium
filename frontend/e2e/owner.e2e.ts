// Every playlist says who it is by: "von dir" for one's own, "von audium" for what audium makes,
// on its page and in the lists.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

test("own playlists are by you, generated ones by audium", async ({ page }) => {
  const lists = await apiJson<{ id: number; name: string }[]>(page, "/playlists");
  const own = lists.find((p) => p.name === "Perf 2000")!;
  await ready(page, `playlists/${own.id}`, "[role=listitem] .title");
  await expect(page.locator("main header")).toContainText("von dir");

  const autos = await apiJson<{ id: number; track_count: number }[]>(page, "/autoplaylists");
  const auto = autos.find((a) => a.track_count > 0)!;
  await ready(page, `discover/${auto.id}`, "main .row .title");
  await expect(page.locator("main .hero .kind")).toContainText("von audium");

  // The cards of an overview page (Entdecken itself may show only tiles: genres, decades).
  await ready(page, "discover/decade/1980", "main a.card");
  await expect(page.locator("main a.card .sub").first()).toContainText(/^von audium · \d+ Titel$/);

  await ready(page, "profile", "h1");
  await expect(page.locator("a.list", { hasText: "Perf 2000" }).first()).toContainText("von dir · ");
});

test("a generated playlist says each thing once", async ({ page }) => {
  const autos = await apiJson<{ id: number; track_count: number }[]>(page, "/autoplaylists");
  const auto = autos.find((a) => a.track_count > 0)!;
  await ready(page, `discover/${auto.id}`, "main .row .title");
  // Kind and origin, name, at most one short sentence, count: no sentence on how audium got the tracks.
  await expect(page.locator("main .hero .origin")).toHaveCount(0);
  expect(await page.locator("main .hero .info > p").count()).toBeLessThanOrEqual(3);

  // The cards of an overview page (Entdecken itself may show only tiles: genres, decades).
  await ready(page, "discover/decade/1980", "main a.card");
  const labels = ["Tags", "Audio-Merkmale", "Klangerkennung", "Liste", "Eigene Regel"];
  expect(labels).toContain(await page.locator("main a.card .badge").first().getAttribute("aria-label"));
  await expect(page.locator("main .legend li[title]")).toHaveCount(0);
});
