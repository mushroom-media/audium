// Accessibility: an axe scan (WCAG 2.2 A and AA) of every page of the web UI, on a desktop and a
// phone screen, logged in and out, and of the website. What axe finds per page is compared with
// e2e/baseline.json by the gate: no rule may break on more elements than before, and no new one.
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  return res.json() as Promise<T>;
}

const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, colorScheme: "light" as const },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, colorScheme: "dark" as const },
  { name: "phone", viewport: { width: 390, height: 844 }, colorScheme: "light" as const },
];

for (const screen of SCREENS) {
  test.describe(`web UI, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme });

    test("all pages", async ({ page }) => {
      const artist = (await apiJson<{ items: { id: number }[] }>(page, "/artists?q=Perf%20Heavy%20Artist&limit=1")).items[0].id;
      const album = (await apiJson<{ items: { id: number }[] }>(page, `/albums?artist_id=${artist}&limit=1`)).items[0].id;
      const playlist = (await apiJson<{ id: number; name: string }[]>(page, "/playlists")).find((p) => p.name === "Perf 2000")!.id;
      const pages: [string, string, string][] = [
        ["home", "./", ".page h1"],
        ["library-tracks", "library?tab=tracks", "[role=listitem] .title"],
        ["library-albums", "library?tab=albums", "a[href*='albums/']"],
        ["library-artists", "library?tab=artists", "a[href*='artists/']"],
        ["album", `albums/${album}`, "h1"],
        ["artist", `artists/${artist}`, "h1"],
        ["playlist", `playlists/${playlist}`, "[role=listitem] .title"],
        ["search", "search?q=Heavy", "a[href*='albums/']"],
        ["discover", "discover", "h1"],
        ["genres", "genres", "h1"],
        ["never-heard", "discover/never-heard", "main .row .title"],
        ["discover-decade", "discover/decade/1980", "main a.card"],
        ["discover-group", "discover/group/genre-decades", "main a.card"],
        ["profile", "profile", "h1"],
        ["favorites", "favorites", "h1, .empty"],
        ["settings", "settings", "h1"],
        ["settings-library", "settings/library", ".tiles"],
      ];
      for (const [name, path, locator] of pages) {
        await ready(page, path, locator);
        await scan(page, `${screen.name}-${name}`);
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
const TYPES: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };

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
      for (const [name, path] of [["en", "/"], ["de", "/de/"]]) {
        await page.goto(origin + path);
        await expect(page.locator("h1").first()).toBeVisible();
        await scan(page, `website-${screen.name}-${name}`);
      }
      await context.close();
    });
  }
});
