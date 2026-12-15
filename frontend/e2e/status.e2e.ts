// What changes without a page load is said to screen readers: the hits of a search and of the
// library filter, and the steps of the setup (focus on the new heading, every step keeps its name).
import { expect, test } from "@playwright/test";
import { ready } from "./axe";

test("the search says how many hits there are", async ({ page }) => {
  await ready(page, "search?q=Heavy", ".tracks .row .title");
  const status = page.locator(".page > [role=status]");
  await expect(status).toHaveText(/^\d+ Treffer$/);
  await page.locator("input[type=search]").first().fill("qqqqqqqq");
  await expect(status).toHaveText("Nichts gefunden.");
});

// Emptied and typed again, the page stays: nothing may be said before the new answer is here.
test("the search says nothing before the answer to the same query typed again", async ({ page }) => {
  await ready(page, "search?q=Heavy", ".tracks .row .title");
  const status = page.locator(".page > [role=status]");
  const field = page.locator("input[type=search]").first();
  await field.fill("");
  await expect(page.locator(".page h1")).toHaveText("Suche");
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/v1/search?*", async (r) => {
    await held;
    await r.fallback();
  });
  const asked = page.waitForRequest("**/api/v1/search?*");
  await field.fill("Heavy");
  await asked;
  await expect(status).toHaveText("");
  answer();
  await expect(status).toHaveText(/^\d+ Treffer$/);
});

test("the library filter says how much is left", async ({ page }) => {
  await ready(page, "library?tab=tracks", "[role=listitem] .title");
  const status = page.locator(".lib > [role=status]");
  await expect(status).toHaveText("");
  const filter = page.locator(".lib input[type=search]");
  await filter.fill("Heavy");
  await expect(status).toHaveText(/^[\d.]+ Titel$/);
  await filter.fill("qqqqqqqq");
  await expect(status).toHaveText("Keine Titel für „qqqqqqqq“.");
});

// The setup stays open to an admin after it is done. Nothing of it is saved here.
test.describe("setup", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/v1/admin/settings", (r) => (r.request().method() === "PATCH" ? r.fulfill({ json: {} }) : r.fallback()));
  });

  test("Weiter and Zurück move the focus to the new heading", async ({ page }) => {
    await ready(page, "setup", ".wizard h1");
    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Was soll audium tun?" })).toBeFocused();
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Wo liegt deine Musik?" })).toBeFocused();
  });

  test("on a phone every step keeps its name", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page, "setup", ".wizard h1");
    const list = page.getByRole("list", { name: "Schritte der Einrichtung" });
    for (const name of ["Konto", "Musik", "Funktionen", "Fertig"]) await expect(list.getByRole("listitem").filter({ hasText: name })).toBeVisible();
    // Read from the accessibility tree: a name hidden with display:none is missing there.
    await expect(list).toMatchAriaSnapshot(`
      - list "Schritte der Einrichtung":
        - listitem: Konto
        - listitem: Musik
        - listitem: Funktionen
    `);
  });
});
