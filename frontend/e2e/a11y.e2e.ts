// Accessibility: an axe scan (WCAG 2.2 A and AA) of every page of the web UI, on a desktop and a
// phone screen, logged in and out, and of the website. What axe finds per page is compared with
// e2e/baseline.json by the gate: no rule may break on more elements than before, and no new one.
// The pages and screens: e2e/pages.ts.
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { expect, test } from "@playwright/test";
import { ready, scan } from "./axe";
import { libraryIds, PAGES, SCREENS } from "./pages";

for (const screen of SCREENS) {
  test.describe(`web UI, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme });

    test("all pages", async ({ page }) => {
      const ids = await libraryIds(page);
      for (const p of PAGES) {
        await p.fixed?.(page);
        await ready(page, p.path(ids), p.ready);
        await scan(page, `${screen.name}-${p.name}`);
      }
    });
  });
}

test.describe("logged out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("login page", async ({ page }) => {
    await ready(page, "./", "input[type=password]");
    await scan(page, "desktop-login");
  });
});

// The website (website/dist, built by `node website/build.mjs`) from a small local server.
const SITE = join(import.meta.dirname, "..", "..", "website", "dist");
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

test.describe("website", () => {
  let server: Server;
  let origin = "";
  test.beforeAll(async () => {
    server = createServer(async (req, res) => {
      let path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)).replace(/^[\\/]+/, "");
      if (path === "" || path.endsWith("/") || path.endsWith("\\")) path = join(path, "index.html");
      try {
        const body = await readFile(join(SITE, path));
        res.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" }).end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });
  test.afterAll(() => server?.close());

  for (const screen of SCREENS) {
    test(`pages, ${screen.name}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: screen.viewport, colorScheme: screen.colorScheme, storageState: { cookies: [], origins: [] } });
      const page = await context.newPage();
      for (const [name, path] of [
        ["en", "/"],
        ["de", "/de/"],
      ]) {
        await page.goto(origin + path);
        await expect(page.locator("h1").first()).toBeVisible();
        await scan(page, `website-${screen.name}-${name}`);
      }
      await context.close();
    });
  }
});
