// The welcome assistant of the apps (routes/Welcome.svelte), on every screen: the first start shows
// it, each of its screens passes axe and the UI checks (keyboard, focus, layout, motion), and the
// two ways, going back, skipping and "seen" work as a person would use them.
//
// The assistant is only in the apps, and the quality gate's audium serves the web build. So this
// test serves the app build (`npm run build:app`, folder dist-app) from a small server of its own
// and opens it in the browser. It needs no audium server: the assistant shows before any sign-in,
// and what the app asks of its Tauri shell is answered by a stand-in below. What no browser can
// show (the system's permission dialog, the folder dialog, the real WebView) is tested in the
// Android app (e2e/android/welcome.android.ts).
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { axeFindings } from "./axe";
import { NARROW, SCREENS } from "./pages";
import { focusFirst, layout, moving, tabWalk, unreachable, watchErrors } from "./ui";

const DIST = join(import.meta.dirname, "..", "dist-app");
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

let server: Server;
let origin = "";

test.beforeAll(async () => {
  if (!existsSync(join(DIST, "index.html"))) throw new Error("dist-app is missing: run `npm run build:app` first (scripts/check.mjs quality does)");
  server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)).replace(/^([/\\]\.\.)+/, "");
    let file = join(DIST, path);
    // An app's route (a reload on /albums/5) is the page itself; a missing file is a 404.
    if (!existsSync(file) || statSync(file).isDirectory()) file = extname(path) ? "" : join(DIST, "index.html");
    if (!file) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

// Nothing of the audium server's session: a context of its own, in German.
test.use({ storageState: { cookies: [], origins: [] }, locale: "de-DE", reducedMotion: "reduce" });

/** The app's Tauri shell, as far as the assistant asks: no folders yet, and the folder dialog is
 * closed without a choice. */
async function standIn(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => (cmd === "local_roots" ? [] : null),
      convertFileSrc: (p: string) => p,
      transformCallback: () => 1,
    };
  });
}

async function first(page: Page) {
  await page.goto(`${origin}/`);
  await expect(page.getByRole("heading", { level: 1, name: "Willkommen bei audium" })).toBeVisible();
}

/** What every screen of the assistant must pass. */
async function check(page: Page, errors: ReturnType<typeof watchErrors>, what: string) {
  await expect(page.locator("main h1")).toHaveCount(1);
  const problems: Record<string, string[]> = {
    axe: await axeFindings(page),
    layout: await layout(page),
    motion: await moving(page),
    unreachable: await unreachable(page),
  };
  const forward = await tabWalk(page, { max: 40 });
  await focusFirst(page);
  const end = await tabWalk(page, { max: 20, back: true, fromStart: true });
  problems.keyboard = [...new Set([...forward.findings, ...end.findings])];
  problems.console = errors.stop();
  expect({ [what]: Object.fromEntries(Object.entries(problems).filter(([, v]) => v.length)) }).toEqual({ [what]: {} });
}

for (const screen of [...SCREENS, NARROW]) {
  test.describe(`welcome assistant, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme });

    for (const way of ["device", "server"] as const) {
      test(`every screen on the way ${way} passes axe and the UI checks`, async ({ page }) => {
        await standIn(page);
        const steps: [string, () => Promise<void>][] = [
          ["welcome", async () => {}],
          ["choose", () => page.getByRole("button", { name: "Weiter" }).click()],
          [way, () => page.getByRole("button", { name: way === "device" ? /Nur auf diesem Gerät/ : /Mit meinem Server verbinden/ }).click()],
        ];
        // Each step has its own watcher: the next step must not count what the one before asked for.
        await first(page);
        for (const [name, go] of steps) {
          await go();
          const errors = watchErrors(page);
          await check(page, errors, name);
        }
      });
    }
  });
}

test.describe("welcome assistant, how it is used", () => {
  test("the first start shows it, in three screens at most", async ({ page }) => {
    await first(page);
    await expect(page.getByText("Schritt 1 von 3")).toBeVisible();
    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByText("Schritt 2 von 3")).toBeVisible();
    await expect(page.getByRole("button", { name: /Nur auf diesem Gerät/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Mit meinem Server verbinden/ })).toBeVisible();
    await page.getByRole("button", { name: /Mit meinem Server verbinden/ }).click();
    await expect(page.getByText("Schritt 3 von 3")).toBeVisible();
  });

  test("a new screen starts with its heading focused, so a screen reader says where it is", async ({ page }) => {
    await first(page);
    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Wie möchtest du starten?" })).toBeFocused();
    await page.getByRole("button", { name: /Nur auf diesem Gerät/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Ordner mit Musik wählen" })).toBeFocused();
  });

  test("Zurück goes back from every screen, Überspringen leads to the sign-in page", async ({ page }) => {
    await first(page);
    await expect(page.getByRole("button", { name: "Zurück" })).toHaveCount(0);
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByRole("button", { name: /Mit meinem Server verbinden/ }).click();
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page.getByText("Schritt 2 von 3")).toBeVisible();
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page.getByText("Schritt 1 von 3")).toBeVisible();
    await page.getByRole("button", { name: "Überspringen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await expect(page.getByLabel("Server")).toBeVisible();
  });

  test("once skipped, it does not come again by itself", async ({ page }) => {
    await first(page);
    await page.getByRole("button", { name: "Überspringen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await expect(page.getByText("Schritt 1 von 3")).toHaveCount(0);
  });

  test("a server that does not answer: a message that says what to check, and the fields stay", async ({ page }) => {
    await first(page);
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByRole("button", { name: /Mit meinem Server verbinden/ }).click();
    await page.getByLabel("Server").fill("127.0.0.1:1");
    await page.getByLabel("Benutzername").fill("anna");
    await page.getByLabel("Passwort").fill("not-a-real-password");
    await page.getByRole("button", { name: "Verbinden" }).click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Prüfe die Adresse");
    await expect(alert).toContainText("VPN");
    await expect(page.getByLabel("Server")).toHaveValue("127.0.0.1:1");
    expect(await axeFindings(page)).toEqual([]);
  });

  test("the way on this device: nothing happens when the folder dialog is closed, and it says so", async ({ page }) => {
    await standIn(page);
    await first(page);
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByRole("button", { name: /Nur auf diesem Gerät/ }).click();
    await page.getByRole("button", { name: "Ordner wählen" }).click();
    await expect(page.getByRole("status")).toContainText("kein Ordner gewählt");
    await expect(page.getByRole("heading", { level: 1, name: "Ordner mit Musik wählen" })).toBeVisible();
  });

  test("English, on request", async ({ page }) => {
    await first(page);
    await page.getByLabel("Sprache / Language").selectOption("en");
    await expect(page.getByRole("heading", { level: 1, name: "Welcome to audium" })).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("Step 2 of 3")).toBeVisible();
    await expect(page.getByRole("button", { name: /Only on this device/ })).toBeVisible();
  });
});
