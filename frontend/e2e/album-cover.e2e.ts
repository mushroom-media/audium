// An admin changes an album's cover from its "…" menu: uploads an own image, removes it again (the
// scanned cover is back), and takes one found online. The search answers are made up here (no
// internet in tests); the server side of the search is tested in backend/tests/test_album_covers.py.
import { expect, test, type Page } from "@playwright/test";
import { scan } from "./axe";

const API = { "X-Requested-With": "audium" };
// A 1×1 PNG: what the made-up search "finds".
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function openAlbum(page: Page): Promise<number> {
  const res = await page.request.get("/api/v1/albums?limit=1", { headers: API });
  const album = ((await res.json()) as { items: { id: number }[] }).items[0].id;
  await page.goto(`albums/${album}`);
  await expect(page.locator("main h1")).toBeVisible({ timeout: 30_000 });
  return album;
}

const coverSrc = (page: Page) => page.locator("main .hero .art img").getAttribute("src");

async function openDialog(page: Page) {
  await page
    .locator("main .hero")
    .getByRole("button", { name: /^Mehr zu / })
    .click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Albumcover" }).click();
  const dialog = page.getByRole("dialog", { name: "Albumcover" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("album cover, admin", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("upload an own cover, then delete it: the scanned cover is back", async ({ page }) => {
    // A run stopped half-way may have left its cover: start from the scanned one.
    const res = await page.request.get("/api/v1/albums?limit=1", { headers: API });
    const id = ((await res.json()) as { items: { id: number }[] }).items[0].id;
    await page.request.delete(`/api/v1/albums/${id}/cover`, { headers: API });
    await openAlbum(page);
    const scanned = await coverSrc(page);

    let dialog = await openDialog(page);
    await expect(dialog.getByRole("button", { name: "Löschen" })).toBeDisabled();
    await scan(page, "desktop-album-cover");
    await dialog.locator("input[type=file]").setInputFiles("public/icon-512.png");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast", { hasText: "Cover geändert" })).toBeVisible();
    await expect.poll(() => coverSrc(page)).not.toBe(scanned);

    dialog = await openDialog(page);
    await dialog.getByRole("button", { name: "Löschen" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast", { hasText: "Cover zurückgesetzt" })).toBeVisible();
    await expect.poll(() => coverSrc(page)).toBe(scanned);
  });

  test("a new cover shows at once on the playing track", async ({ page }) => {
    const id = await openAlbum(page);
    await page.request.delete(`/api/v1/albums/${id}/cover`, { headers: API });
    await page.locator("main .row .title").first().dblclick();
    const playing = page.locator(".now .slide:not([inert]) .art img");
    const before = (await playing.count()) ? await playing.getAttribute("src") : null;

    const dialog = await openDialog(page);
    await dialog.locator("input[type=file]").setInputFiles("public/icon-512.png");
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await playing.getAttribute("src"))?.replace(/\/\d+$/, "")).not.toBe(before?.replace(/\/\d+$/, ""));
    await page.request.delete(`/api/v1/albums/${id}/cover`, { headers: API });
  });

  test("search online: only on the click, stored only on 'Übernehmen', another search if nothing is found", async ({ page }) => {
    const asked: Record<string, string>[] = [];
    let stored: unknown = null;
    await page.route("**/api/v1/albums/*/cover/search", async (route) => {
      const body = route.request().postDataJSON() as Record<string, string>;
      asked.push(body);
      const title = body.title ?? "Album";
      const found = title === "Gefunden" ? { mbid: "mb-1", title, artist: "A", year: 1999, preview: PIXEL } : null;
      await route.fulfill({ json: { title, artist: "A", found } });
    });
    await page.route("**/api/v1/albums/*/cover/online", async (route) => {
      stored = route.request().postDataJSON();
      await route.fulfill({ json: { cover: null, custom_cover: true } });
    });
    await openAlbum(page);

    const dialog = await openDialog(page);
    expect(asked).toEqual([]);
    await dialog.getByRole("button", { name: "Online suchen" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Nichts gefunden.");
    expect(asked).toEqual([{}]); // the album as it is: the server knows title, artist and release id

    const title = dialog.getByRole("textbox", { name: "Titel" });
    await expect(title).toHaveValue("Album");
    await title.fill("Gefunden");
    await title.press("Enter");
    await expect(dialog.getByRole("img", { name: "Cover von Gefunden" })).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText("");
    expect(asked[1]).toEqual({ title: "Gefunden", artist: "A" });
    expect(stored).toBeNull();
    await scan(page, "desktop-album-cover-found");

    await dialog.getByRole("button", { name: "Übernehmen" }).click();
    await expect(dialog).toBeHidden();
    expect(stored).toEqual({ mbid: "mb-1" });
  });
});
