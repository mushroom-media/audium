// The play button on a playlist's cover, saving one of audium's playlists from its head, and
// audium's own question before a playlist is deleted.
import { expect, test, type Page } from "@playwright/test";
import { axeFindings, ready } from "./axe";
import { apiJson } from "./pages";

test.use({ viewport: { width: 1440, height: 900 } });

const HEADERS = { "X-Requested-With": "audium" };
const source = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("audium.player") ?? "{}")?.source?.ref ?? null);

test("pointing at a sidebar playlist puts a play button on its cover", async ({ page }) => {
  await ready(page, "", "nav a.pl[href*='playlists/']");
  const link = page.locator("nav a.pl[href*='playlists/']").first();
  const id = (await link.getAttribute("href"))!.split("/").pop()!;
  const play = link.getByRole("button", { name: / abspielen$/ });
  await expect(play).toHaveCount(0);

  await link.hover();
  await expect(play).toBeVisible();
  const url = page.url();
  await play.click();
  await expect.poll(() => source(page)).toBe(`playlist:${id}`);
  expect(page.url()).toBe(url); // it plays without opening the playlist
});

test("the keyboard reaches the play button after the playlist's link", async ({ page }) => {
  await ready(page, "", "nav a.pl[href*='playlists/']");
  const link = page.locator("nav a.pl[href*='playlists/']").first();
  await link.focus();
  await page.keyboard.press("Tab");
  await expect(link.getByRole("button", { name: / abspielen$/ })).toBeFocused();
  expect(await axeFindings(page, "nav.side")).toEqual([]);
});

test("the heart in the head saves audium's playlist and takes it out again", async ({ page }) => {
  const autos = await apiJson<{ id: number; name: string; track_count: number }[]>(page, "/autoplaylists");
  const auto = autos.find((a) => a.track_count > 0)!;
  await ready(page, `discover/${auto.id}`, "main .row .title");
  const toggle = page.locator("main .hero").getByRole("button", { name: "In deiner Bibliothek speichern" });
  const side = page.locator("nav.side").getByRole("link", { name: auto.name });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(side).toBeVisible();
  expect(await axeFindings(page, "main .hero")).toEqual([]);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(side).toHaveCount(0);
});

test("deleting a playlist asks in audium's own dialog", async ({ page }) => {
  const made = await page.request.post("/api/v1/playlists", { headers: HEADERS, data: { name: "Zum Löschen" } });
  expect(made.ok()).toBeTruthy();
  const { id } = (await made.json()) as { id: number };
  const browserDialogs: string[] = [];
  page.on("dialog", (d) => {
    browserDialogs.push(d.message());
    void d.dismiss();
  });
  try {
    await ready(page, `playlists/${id}`, "main h1");
    const more = page.locator("main .hero").getByRole("button", { name: /^Mehr zu / });
    const ask = async () => {
      await more.click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Löschen" }).click();
    };
    const dialog = page.getByRole("dialog", { name: "Playlist löschen" });

    await ask();
    await expect(dialog).toContainText("„Zum Löschen“ wirklich löschen?");
    await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    expect(await axeFindings(page, "dialog[open]")).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();

    await ask();
    await dialog.getByRole("button", { name: "Löschen" }).click();
    await expect(page).not.toHaveURL(new RegExp(`/playlists/${id}$`));
    expect((await apiJson<{ id: number }[]>(page, "/playlists")).map((p) => p.id)).not.toContain(id);
    expect(browserDialogs).toEqual([]);
  } finally {
    await page.request.delete(`/api/v1/playlists/${id}`, { headers: HEADERS }); // already gone when the test passed
  }
});
