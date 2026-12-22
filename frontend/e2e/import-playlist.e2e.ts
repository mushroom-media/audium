// "Playlist importieren" (Playlists page): a file is matched with the library by the server and
// shown before anything is saved. The dialog's second step has to pass the checks of ui-dialogs.e2e.ts
// too (focus, layout, axe, no console error), with unsure and missing matches listed, and what the
// user keeps (an unsure match ticked off) is what is saved. The first test sends a real file to the
// real server; the others pin the answer, so that the states do not depend on the synthetic library.
import { expect, test, type Page } from "@playwright/test";
import { axeFindings, ready } from "./axe";
import { apiJson, libraryIds, NARROW, SCREENS } from "./pages";
import { layout, moving, tabWalk, unreachable, watchErrors } from "./ui";

const DIALOG = "dialog[open]";
const track = (id: number, title: string) => ({ id, title, artist: "Band", album: "Album", duration_ms: 180_000 });
const PREVIEW = {
  format: "csv",
  name: "Aus Datei",
  total: 6,
  found: 2,
  unsure: 2,
  missing: 2,
  entries: [
    { artist: "Band", title: "Eins", status: "found", track: track(11, "Eins") },
    { artist: "Band", title: "Zwei (Remastered)", status: "unsure", track: track(12, "Zwei") },
    { artist: "Band", title: "Weg", status: "missing", track: null },
    { artist: "Band", title: "Drei - Live", status: "unsure", track: track(13, "Drei") },
    { artist: "Band", title: "Vier", status: "found", track: track(14, "Vier") },
    { artist: "", title: "fehlt.mp3", status: "missing", track: null },
  ],
};

async function open(page: Page) {
  await ready(page, "playlists", "h1");
  const opener = page.getByRole("button", { name: "Importieren" });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(DIALOG)).toBeVisible();
  return opener;
}

const choose = (page: Page, name: string, text: string) =>
  page.locator("#import-file").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text, "utf8") });

/** A file dragged from the desktop onto an element. */
async function dropFile(page: Page, target: string, name: string, text: string) {
  const transfer = await page.evaluateHandle(
    ([n, body]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([body], n, { type: "text/csv" }));
      return dt;
    },
    [name, text],
  );
  await page.dispatchEvent(target, "dragenter", { dataTransfer: transfer });
  await page.dispatchEvent(target, "dragover", { dataTransfer: transfer });
  await page.dispatchEvent(target, "drop", { dataTransfer: transfer });
}

/** The checks of ui-dialogs.e2e.ts, for the dialog as it is now. */
async function findings(page: Page) {
  return Object.fromEntries(
    Object.entries({
      motion: await moving(page),
      layout: await layout(page, DIALOG),
      unreachable: await unreachable(page, DIALOG),
      axe: await axeFindings(page, DIALOG),
      keyboard: (await tabWalk(page, { max: 40, inside: true })).findings,
    }).filter(([, v]) => v.length),
  );
}

for (const screen of [...SCREENS, NARROW]) {
  test.describe(`import playlist, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme, reducedMotion: "reduce" });

    test("a real file is matched by the server and the preview says what it found", async ({ page }) => {
      const { items } = await apiJson<{ items: { title: string; artist: string }[] }>(page, "/tracks?limit=3&sort=title");
      const errors = watchErrors(page);
      const opener = await open(page);
      expect(await findings(page)).toEqual({});
      const csv = ["Title,Artist", ...items.map((t) => `"${t.title}","${t.artist}"`), "Kein Lied,Niemand"].join("\n");
      await choose(page, "Mix.csv", csv);
      await expect(page.locator(DIALOG).getByRole("status").first()).toContainText("3 von 4 gefunden");
      await expect(page.locator(DIALOG).getByLabel("Name", { exact: true })).toHaveValue("Mix");
      await expect(page.locator(DIALOG).getByRole("button", { name: /^Erstellen mit 3 Titel/ })).toBeEnabled();
      await page.keyboard.press("Escape");
      await expect(page.locator(DIALOG)).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(errors.stop().filter((e) => !/HTTP 4\d\d/.test(e))).toEqual([]);
    });

    test("a file that is no playlist says what to do", async ({ page }) => {
      await open(page);
      await page.route("**/api/v1/playlists/import/preview**", (route) =>
        route.fulfill({ status: 400, json: { error: { code: "bad_request", message: "the file has no tracks" } } }),
      );
      await choose(page, "leer.m3u", "#EXTM3U\n");
      await expect(page.locator(DIALOG).getByRole("alert")).toContainText("In der Datei stehen keine Titel");
      expect(await findings(page)).toEqual({});
    });

    test("the unsure and the missing ones are listed, and what is ticked off is not saved", async ({ page }) => {
      const mine = await apiJson<{ id: number }>(page, `/playlists/${(await libraryIds(page)).playlist}`);
      await page.route("**/api/v1/playlists/import/preview**", (route) => route.fulfill({ json: PREVIEW }));
      let saved: { name: string; track_ids: number[] } | null = null;
      await page.route("**/api/v1/playlists/import", (route) => {
        saved = route.request().postDataJSON();
        return route.fulfill({ status: 201, json: mine });
      });
      await open(page);
      await choose(page, "aus-datei.csv", "Title,Artist\nx,y\n");
      const dialog = page.locator(DIALOG);
      await expect(dialog.getByRole("status").first()).toContainText("4 von 6 gefunden");
      await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
      await expect(dialog.getByRole("checkbox")).toHaveCount(2);
      await dialog.getByText("Nicht gefunden: 2").click();
      await dialog.getByText("Sicher gefunden: 2").click();
      await expect(dialog.getByRole("list", { name: "Nicht gefundene Titel" })).toContainText("fehlt.mp3");
      await expect(dialog.getByRole("list", { name: "Sicher gefundene Titel" })).toContainText("Band – Vier");
      expect(await findings(page)).toEqual({});

      await dialog.getByRole("checkbox", { name: /Drei - Live/ }).uncheck();
      await expect(dialog.getByRole("button", { name: /^Erstellen mit 3 Titel/ })).toBeVisible();
      await dialog.getByRole("button", { name: /^Erstellen mit 3 Titel/ }).click();
      await expect(page).toHaveURL(new RegExp(`/playlists/${mine.id}$`));
      expect(saved).toEqual({ name: "Aus Datei", track_ids: [11, 12, 14] });
    });
    test("a file dropped on the page opens the import and is matched at once", async ({ page }) => {
      await page.route("**/api/v1/playlists/import/preview**", (route) => route.fulfill({ json: PREVIEW }));
      await ready(page, "playlists", "h1");
      await dropFile(page, "h1", "Liked_Songs.csv", "Title,Artist\nx,y\n");
      const dialog = page.locator(DIALOG);
      await expect(dialog.getByRole("status").first()).toContainText("4 von 6 gefunden");
      await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Aus Datei");
      expect(await findings(page)).toEqual({});
    });

    test("a file dropped into the import dialog is matched too", async ({ page }) => {
      await page.route("**/api/v1/playlists/import/preview**", (route) => route.fulfill({ json: PREVIEW }));
      await open(page);
      await expect(page.locator(DIALOG).getByText("Datei hierher ziehen")).toBeVisible();
      await dropFile(page, "#import-file", "x.csv", "Title,Artist\nx,y\n");
      await expect(page.locator(DIALOG).getByRole("status").first()).toContainText("4 von 6 gefunden");
    });

    test('"Neue Playlist" offers the import, and a file dropped on it is matched', async ({ page }) => {
      await page.route("**/api/v1/playlists/import/preview**", (route) => route.fulfill({ json: PREVIEW }));
      await ready(page, "playlists", "h1");
      await page.getByRole("button", { name: "Neu", exact: true }).click();
      const dialog = page.locator(DIALOG);
      await expect(dialog.getByRole("button", { name: "Aus Datei importieren" })).toBeVisible();
      expect(await findings(page)).toEqual({});
      await dialog.getByRole("button", { name: "Aus Datei importieren" }).click();
      await expect(dialog.getByText("Datei hierher ziehen")).toBeVisible();
      await dialog.getByRole("button", { name: "Abbrechen" }).last().click(); // the import closes the dialog under it too
      await expect(dialog).toHaveCount(0);

      await page.getByRole("button", { name: "Neu", exact: true }).click();
      await dropFile(page, "dialog[open] form", "Liked_Songs.csv", "Title,Artist\nx,y\n");
      await expect(page.locator(DIALOG).getByRole("status").first()).toContainText("4 von 6 gefunden");
      await expect(page.locator(DIALOG)).toHaveCount(2); // the new playlist and the import on top of it, not a third one from the page behind
    });
  });
}
