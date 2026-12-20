// An admin sets the picture of an artist from its "…" menu: upload an own one (it shows on the artist
// page), remove it (the artist is locked for the online lookup, with a question first), and lift that
// again. Runs against the real server; the lookup at Wikimedia is tested in backend/tests/test_artist_images.py.
import { expect, test, type Page } from "@playwright/test";
import { scan } from "./axe";

const API = { "X-Requested-With": "audium" };

async function openDialog(page: Page, id: number) {
  await page.goto(`artists/${id}`);
  await expect(page.locator("main h1")).toBeVisible({ timeout: 30_000 });
  await page
    .locator("main .hero")
    .getByRole("button", { name: /^Mehr zu / })
    .click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Künstlerbild" }).click();
  const dialog = page.getByRole("dialog", { name: /^Künstlerbild: / });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("artist picture, admin", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("upload an own picture, remove it with a question, search again", async ({ page }) => {
    const res = await page.request.get("/api/v1/artists?limit=1", { headers: API });
    const id = ((await res.json()) as { items: { id: number }[] }).items[0].id;
    await page.request.post(`/api/v1/artists/${id}/image/search`, { headers: API }); // a stopped run may have left a lock

    let dialog = await openDialog(page, id);
    await expect(dialog).toContainText("Kein eigenes Bild");
    await scan(page, "desktop-artist-image", "dialog[open]");

    await dialog.locator("input[type=file]").setInputFiles("public/icon-512.png");
    await expect(dialog).toContainText("hochgeladen");
    await expect(page.locator(".toast", { hasText: "Künstlerbild gespeichert" })).toBeVisible();

    await dialog.getByRole("button", { name: "Entfernen" }).click();
    const question = page.getByRole("dialog", { name: "Künstlerbild entfernen?" });
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Entfernen" }).click();
    await expect(dialog).toContainText("kein Bild mehr gesucht");
    await expect(dialog.getByRole("button", { name: "Wieder automatisch suchen" })).toBeVisible();

    await dialog.getByRole("button", { name: "Wieder automatisch suchen" }).click();
    await expect(dialog.getByRole("button", { name: "Entfernen" })).toBeVisible();
    await dialog.getByRole("button", { name: "Schließen" }).click();
    await expect(dialog).toBeHidden();
    dialog = await openDialog(page, id);
    await expect(dialog).not.toContainText("kein Bild mehr gesucht");
  });
});
