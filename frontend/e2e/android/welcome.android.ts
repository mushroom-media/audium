// The welcome assistant of the first start (routes/Welcome.svelte) in the real app: it opens before
// any sign-in, the way with a server logs in to the test server through it, skipping leads to the
// sign-in page as before, and once seen it stays away. The screens' accessibility and layout run in
// the browser (e2e/welcome.e2e.ts); what only the app can show is here. The way "on this device"
// ends in Android's own permission dialog, which Playwright cannot drive: it was tried by hand.
import { consoleErrors, expect, test } from "./app";
import { PASSWORD, SERVER, USER } from "./server.mjs";

test("the first start opens the assistant, in the language of the phone, with no way back at the first screen", async ({ device, app: { page } }) => {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(/Schritt 1 von 3|Step 1 of 3/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Zurück|Back/ })).toHaveCount(0);
  expect(consoleErrors(device), "console errors").toEqual([]);
});

test("the way with a server: address and account in the assistant, then the start page", async ({ device, app: { page } }) => {
  await page.getByLabel("Sprache / Language").selectOption("de");
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.getByText("Schritt 2 von 3")).toBeVisible();
  await page.getByRole("button", { name: /Mit meinem Server verbinden/ }).click();
  await expect(page.getByText("Schritt 3 von 3")).toBeVisible();
  await page.getByLabel("Server").fill(SERVER);
  await page.getByLabel("Benutzername").fill(USER);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await page.getByRole("button", { name: "Verbinden" }).click();
  await expect(page.locator("nav.tabs a").first()).toBeVisible();
  await expect(page.locator("header.top .top-logo")).toBeVisible();
  expect(consoleErrors(device), "console errors").toEqual([]);
});

test("a wrong password says so and what to do, and the fields stay", async ({ app: { page } }) => {
  await page.getByLabel("Sprache / Language").selectOption("de");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: /Mit meinem Server verbinden/ }).click();
  await page.getByLabel("Server").fill(SERVER);
  await page.getByLabel("Benutzername").fill(USER);
  await page.getByLabel("Passwort").fill(`${PASSWORD}-wrong`);
  await page.getByRole("button", { name: "Verbinden" }).click();
  await expect(page.getByRole("alert")).toContainText("Prüfe beides");
  await expect(page.getByLabel("Benutzername")).toHaveValue(USER);
});

test("Überspringen leads to the sign-in page, and after a reload the assistant stays away", async ({ app: { page } }) => {
  await page.getByLabel("Sprache / Language").selectOption("de");
  await page.getByRole("button", { name: "Überspringen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  await expect(page.getByLabel("Server")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  await expect(page.getByText("Schritt 1 von 3")).toHaveCount(0);
});

test("opened again from the settings, and closed back to where it was", async ({ app: { page } }) => {
  await page.getByLabel("Sprache / Language").selectOption("de");
  await page.getByRole("button", { name: "Weiter" }).click();
  await page.getByRole("button", { name: /Mit meinem Server verbinden/ }).click();
  await page.getByLabel("Server").fill(SERVER);
  await page.getByLabel("Benutzername").fill(USER);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await page.getByRole("button", { name: "Verbinden" }).click();
  await expect(page.locator("nav.tabs a").first()).toBeVisible();
  // Settings > About has the button that opens it again; it is not shown by itself any more.
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "/settings/about";
    document.body.append(a);
    a.click();
    a.remove();
  });
  await page.getByRole("button", { name: "Assistent öffnen" }).click();
  await expect(page.getByText("Schritt 1 von 3")).toBeVisible();
  await page.getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByRole("button", { name: "Assistent öffnen" })).toBeVisible();
});
