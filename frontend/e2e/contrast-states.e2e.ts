// Text contrast (WCAG 1.4.3, 4.5:1) of the states the other scans never see, because the synthetic
// library has no missing file, no list entry the library lacks, no switched-off radio source and
// no failing stream: they are staged here, by changing what the server answers (the real answer
// with a few entries changed), light and dark, on a desktop and a phone. axe's colour-contrast
// rule takes opacity into account, so a row that is only made paler fails. Besides the contrast,
// the missing files say so in words, not only by their colour (1.4.1).
import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ready } from "./axe";
import { libraryIds } from "./pages";

const SCREENS = [
  { name: "desktop light", colorScheme: "light", viewport: { width: 1440, height: 900 } },
  { name: "desktop dark", colorScheme: "dark", viewport: { width: 1440, height: 900 } },
  { name: "phone light", colorScheme: "light", viewport: { width: 390, height: 844 } },
  { name: "phone dark", colorScheme: "dark", viewport: { width: 390, height: 844 } },
] as const;

/** axe's colour-contrast on `selector` only: the lowest ratio it measured, and what failed. It
 * must have measured something: an element axe cannot judge ("incomplete") is not a pass. */
async function contrast(page: Page, selector: string) {
  const result = await new AxeBuilder({ page }).withRules(["color-contrast"]).include(selector).analyze();
  const ratios = [...result.passes, ...result.violations]
    .flatMap((r) => r.nodes)
    .flatMap((n) => n.any)
    .map((c) => Number((c.data as { contrastRatio?: number } | undefined)?.contrastRatio))
    .filter((n) => n > 0);
  expect(
    result.incomplete.flatMap((r) => r.nodes.map((n) => n.target.join(" "))),
    `${selector} not measurable`,
  ).toEqual([]);
  expect(ratios.length, `${selector} measured`).toBeGreaterThan(0);
  const low = result.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")}: ${n.any[0]?.message}`));
  console.log(`${selector}: lowest ${Math.min(...ratios).toFixed(2)}:1`);
  expect(low).toEqual([]);
}

/** The real answer of the server, changed before the page gets it. */
async function change(page: Page, url: RegExp, edit: (json: Record<string, unknown>) => Record<string, unknown>) {
  await page.route(url, async (route: Route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: edit(await response.json()) });
  });
}

for (const screen of SCREENS) {
  test.describe(`contrast of staged states, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme, reducedMotion: "reduce" });

    test("tracks whose file is missing", async ({ page }) => {
      const { playlist } = await libraryIds(page);
      await change(page, new RegExp(`/api/v1/playlists/${playlist}/items`), (json) => {
        const items = json.items as { available: boolean }[];
        items.slice(0, 3).forEach((item) => (item.available = false));
        return json;
      });
      await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
      const rows = page.locator("main .row.unavailable");
      await expect(rows).toHaveCount(3);
      // said in words in the row, once (the row's tooltip does not say it again)
      await expect(rows.first().locator(".gone")).toHaveText("Datei fehlt");
      await expect(rows.first()).not.toHaveAttribute("title", /./);
      await page.waitForTimeout(400);
      await contrast(page, "main .row.unavailable");
      // hovering a row gives it a darker background
      if (screen.viewport.width > 720) {
        await rows.first().hover();
        await contrast(page, "main .row.unavailable");
      }
    });

    test("chart entries the library does not have", async ({ page }) => {
      const base = (id: number) => ({
        id,
        key: "chart-contrast",
        generator: "chart",
        origin: "lists",
        detected_tracks: null,
        list_size: 3,
        name: "Chart",
        description: null,
        track_count: 0,
        duration_ms: 0,
        cover: null,
        generated_at: null,
        rule: null,
        status: "published",
        access: "all",
      });
      await page.route(/\/api\/v1\/autoplaylists\/9999\/items/, (route) =>
        route.fulfill({
          json: {
            items: [1, 2, 3].map((n) => ({ reason: `Platz ${n}`, track: null, missing: { artist: `Band ${n}`, title: `Lied ${n}` } })),
          },
        }),
      );
      await page.route(/\/api\/v1\/autoplaylists\/9999$/, (route) => route.fulfill({ json: base(9999) }));
      await ready(page, "discover/9999", ".missing");
      const rows = page.locator(".missing");
      await expect(rows).toHaveCount(3);
      // on a phone the long label is hidden: the short one says it in the line
      const gone = rows.first().locator(".mgone");
      if (screen.viewport.width <= 640) await expect(gone).toHaveText("Datei fehlt");
      else await expect(gone).toBeHidden();
      await page.waitForTimeout(400);
      await contrast(page, ".missing");
    });

    test("the error above the player bar", async ({ page }) => {
      const { album } = await libraryIds(page);
      await ready(page, `albums/${album}`, "main .row .title");
      await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
      // the synthetic library has no audio files: the stream fails
      await expect(page.locator("footer.bar .error")).toBeVisible();
      await page.waitForTimeout(400);
      await contrast(page, "footer.bar .error");
    });

    test("Settings > Reset", async ({ page }) => {
      await ready(page, "settings/reset", ".btn.danger");
      await contrast(page, ".btn.danger");
      await page.locator(".btn.danger").first().hover();
      await contrast(page, ".btn.danger");
    });

    test("Settings > Radio, a source that is off", async ({ page }) => {
      await change(page, /\/api\/v1\/admin\/radio\/sources$/, (json) => {
        const sources = json.sources as Record<string, { on: boolean }>;
        sources.sound.on = false;
        sources.features.on = false;
        return json;
      });
      await ready(page, "settings/radio", ".pct");
      // the two switched off here, and whichever the server has off by itself
      expect(await page.locator(".pct", { hasText: "aus" }).count()).toBeGreaterThanOrEqual(2);
      await contrast(page, ".pct");
    });
  });
}
