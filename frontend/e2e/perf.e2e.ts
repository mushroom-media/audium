// Load times of the heavy pages on the synthetic library (100,000+ tracks, an artist with 400
// albums who appears on 300 more, playlists of 20,000 and 2,000 tracks). Every step runs RUNS
// times; the median time counts, and the smallest number of requests, covers and bytes (see
// measure). The gate (e2e/gate.mjs) compares with e2e/baseline.json.
import { expect, test, type Page } from "@playwright/test";
import { scanState } from "./scan";
import { domNodes, median, save, watchApi } from "./metrics";

const RUNS = 3;
const TRACK_ROW = "[role=list] [role=listitem] .title";

// Every run starts cold: no HTTP cache and no service worker. Whether a cover came from a cache
// (and whether the service worker was active yet) depended on timing, so the same code counted
// 0 covers once and 18 another time. Cold, the counts are the same on every machine.
test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  // The app remembers scroll positions per page (sessionStorage): without this, the second run
  // of "scroll to the end" would open the playlist already at its end and load nothing.
  await page.addInitScript(() => sessionStorage.clear());
});

interface Step {
  /** Sets the page up before the clock starts (not measured). */
  before?: (page: Page) => Promise<void>;
  /** What is measured: from here until `ready` is visible. */
  /** `run`: 0 … RUNS - 1, e.g. to jump to another place each time. */
  act: (page: Page, run: number) => Promise<unknown>;
  ready: (page: Page) => ReturnType<Page["locator"]>;
  budget_ms: number;
}

async function measure(page: Page, name: string, step: Step) {
  const times: number[] = [];
  let requests = Infinity;
  let bytes = Infinity;
  let covers = Infinity;
  for (let i = 0; i < RUNS; i++) {
    if (step.before) {
      // What `before` sets off (the covers of a playlist's header, ...) must not count as the
      // step's: watchApi waits until those requests are done and the page is quiet.
      const before = step.before;
      await watchApi(page, () => before(page));
    }
    const started = Date.now();
    const watched = await watchApi(page, async () => {
      await step.act(page, i);
      await expect(step.ready(page).first()).toBeVisible({ timeout: 30_000 });
      return Date.now() - started;
    });
    times.push(watched.value);
    // The smallest of the runs counts, without what a slow moment of the machine let through (a
    // list drawn half-way while scrolling loads one page and a few covers more). A real
    // regression (N+1, a list no longer virtual) shows in every run, so it still fails.
    requests = Math.min(requests, watched.requests);
    bytes = Math.min(bytes, watched.bytes);
    covers = Math.min(covers, watched.covers);
  }
  const metric = {
    kind: "perf" as const,
    ms: median(times),
    budget_ms: step.budget_ms,
    requests,
    covers,
    dom_nodes: await domNodes(page),
  };
  save(`perf-${name}`, metric);
  console.log(`${name}: ${metric.ms} ms (runs ${times.join(", ")}), ${requests} requests, ${covers} covers, ${bytes} B, ${metric.dom_nodes} nodes`);
  // AUDIUM_PERF_REPORT=1 (scripts/perf-local.sh): only measure, e.g. on a bigger library than
  // the budgets are made for; the report shows what is over.
  if (!process.env.AUDIUM_PERF_REPORT) expect(metric.ms, `${name} over its budget`).toBeLessThanOrEqual(step.budget_ms);
}

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

let heavyArtist = 0;
let bigPlaylist = 0;
let somePlaylist = 0;
let someAlbum = 0;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  const artists = await apiJson<{ items: { id: number }[] }>(page, "/artists?q=Perf%20Heavy%20Artist&limit=1");
  heavyArtist = artists.items[0].id;
  const lists = await apiJson<{ id: number; name: string }[]>(page, "/playlists");
  bigPlaylist = lists.find((p) => p.name === "Perf 20000")!.id;
  somePlaylist = lists.find((p) => p.name === "Perf 2000")!.id;
  const albums = await apiJson<{ items: { id: number }[] }>(page, "/albums?artist_id=" + heavyArtist + "&limit=1");
  someAlbum = albums.items[0].id;
  // the light counterparts, only in a library made with --scenarios (scripts/perf-local.sh)
  const first = async (path: string) => (await apiJson<{ items: { id: number }[] }>(page, path)).items[0]?.id ?? 0;
  soloArtist = await first("/artists?q=Perf%20Solo%20Artist&limit=1");
  singleAlbum = soloArtist ? await first(`/albums?artist_id=${soloArtist}&limit=1`) : 0;
  boxAlbum = await first("/albums?q=Perf%20Box%20Set&limit=1");
  tinyPlaylist = lists.find((p) => p.name === "Perf 1")?.id ?? 0;
  await page.close();
});

// Light counterparts of the heavy cases (scripts/perf-local.sh, a library made with --scenarios):
// a big artist, album, playlist or search should load about as fast as a tiny one.
let soloArtist = 0;
let singleAlbum = 0;
let boxAlbum = 0;
let tinyPlaylist = 0;

test("artist with a single track", async ({ page }) => {
  test.skip(!soloArtist, "library without --scenarios");
  await measure(page, "artist-solo", {
    before: blank,
    act: (p) => p.goto(`artists/${soloArtist}`),
    ready: (p) => p.getByRole("heading", { level: 1 }),
    budget_ms: 1500,
  });
});

test("album with a single track", async ({ page }) => {
  test.skip(!singleAlbum, "library without --scenarios");
  await measure(page, "album-single", {
    before: blank,
    act: (p) => p.goto(`albums/${singleAlbum}`),
    ready: (p) => p.locator("main .row .title"),
    budget_ms: 1500,
  });
});

test("box set with 200 tracks", async ({ page }) => {
  test.skip(!boxAlbum, "library without --scenarios");
  await measure(page, "album-box", { before: blank, act: (p) => p.goto(`albums/${boxAlbum}`), ready: (p) => p.locator("main .row .title"), budget_ms: 1500 });
});

test("playlist with 1 track", async ({ page }) => {
  test.skip(!tinyPlaylist, "library without --scenarios");
  await measure(page, "playlist-1", { before: blank, act: (p) => p.goto(`playlists/${tinyPlaylist}`), ready: (p) => p.locator(TRACK_ROW), budget_ms: 1500 });
});

test("search with exactly one hit", async ({ page }) => {
  test.skip(!soloArtist, "library without --scenarios");
  await measure(page, "search-unique", {
    before: async (p) => {
      await p.goto("search");
      await expect(p.getByRole("searchbox").or(p.locator("input[type=search]")).first()).toBeVisible();
    },
    act: (p) => p.getByRole("searchbox").or(p.locator("input[type=search]")).first().fill("Zyxwvut"),
    ready: (p) => p.locator(".title").filter({ hasText: "Perf Lonely Zyxwvut" }),
    budget_ms: 1000,
  });
});

const goto = (path: string) => (page: Page) => page.goto(path);
const blank = async (page: Page) => {
  await page.goto("about:blank");
};

test("start page, first visit", async ({ page }) => {
  await measure(page, "home", { before: blank, act: goto("./"), ready: (p) => p.locator("main h1, .page h1"), budget_ms: 1500 });
});

test("library: all tracks", async ({ page }) => {
  await measure(page, "library-tracks", { before: blank, act: goto("library?tab=tracks"), ready: (p) => p.locator(TRACK_ROW), budget_ms: 1500 });
});

test("library: jump far down the track list", async ({ page }) => {
  await measure(page, "library-tracks-jump", {
    before: async (p) => {
      await p.goto("library?tab=tracks");
      await expect(p.locator(TRACK_ROW).first()).toBeVisible();
    },
    // A fixed place per run (not a random one): the same pages and covers load on every machine.
    act: (p, run) =>
      p.locator(".scroller:has([role=list])").evaluate(
        (el, f) => {
          el.scrollTop = el.scrollHeight * f;
        },
        0.6 + run * 0.05,
      ),
    // a row drawn with its title (not a skeleton) far below the top
    ready: (p) =>
      p
        .locator("[role=listitem]")
        .filter({ has: p.locator(".title") })
        .nth(3),
    budget_ms: 800,
  });
});

test("library: albums", async ({ page }) => {
  await measure(page, "library-albums", { before: blank, act: goto("library?tab=albums"), ready: (p) => p.locator("a[href*='albums/']"), budget_ms: 1500 });
});

test("library: artists", async ({ page }) => {
  await measure(page, "library-artists", { before: blank, act: goto("library?tab=artists"), ready: (p) => p.locator("a[href*='artists/']"), budget_ms: 1500 });
});

test("artist with 400 albums and 300 appearances", async ({ page }) => {
  await measure(page, "artist-heavy", {
    before: blank,
    act: (p) => p.goto(`artists/${heavyArtist}`),
    ready: (p) => p.getByRole("heading", { level: 1, name: "Perf Heavy Artist" }),
    budget_ms: 1500,
  });
  await measure(page, "artist-heavy-appears-on", {
    before: async (p) => {
      await p.goto(`artists/${heavyArtist}`);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
    },
    act: (p) => p.getByRole("heading", { name: "Mitgewirkt auf" }).scrollIntoViewIfNeeded(),
    ready: (p) => p.locator("section.appears a[href*='albums/']"),
    budget_ms: 800,
  });
});

test("album page", async ({ page }) => {
  await measure(page, "album", { before: blank, act: (p) => p.goto(`albums/${someAlbum}`), ready: (p) => p.locator("main .row .title"), budget_ms: 1500 });
});

test("playlist with 20,000 tracks", async ({ page }) => {
  await measure(page, "playlist-20000", { before: blank, act: (p) => p.goto(`playlists/${bigPlaylist}`), ready: (p) => p.locator(TRACK_ROW), budget_ms: 1500 });
  await measure(page, "playlist-20000-end", {
    before: async (p) => {
      await p.goto(`playlists/${bigPlaylist}`);
      await expect(p.locator(TRACK_ROW).first()).toBeVisible();
    },
    act: (p) =>
      p.locator(".scroller:has([role=list])").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      }),
    ready: (p) =>
      p
        .locator("[role=listitem]")
        .filter({ has: p.locator(".title") })
        .nth(3),
    budget_ms: 800,
  });
});

test("playlist with 2,000 tracks", async ({ page }) => {
  await measure(page, "playlist-2000", { before: blank, act: (p) => p.goto(`playlists/${somePlaylist}`), ready: (p) => p.locator(TRACK_ROW), budget_ms: 1500 });
});

test("search as you type", async ({ page }) => {
  await measure(page, "search", {
    before: async (p) => {
      await p.goto("search");
      await expect(p.getByRole("searchbox").or(p.locator("input[type=search]")).first()).toBeVisible();
    },
    act: (p) => p.getByRole("searchbox").or(p.locator("input[type=search]")).first().fill("Heavy Album 12"),
    ready: (p) => p.locator("a[href*='albums/']").filter({ hasText: "Heavy Album 12" }),
    budget_ms: 1000,
  });
});

/** "Noch nie gehört" with fixed tracks (the first 30 by title) and the given picture. The server
 * picks others every week: the pages that show it would measure the week. The server's side is in
 * backend/perf. */
async function fixNeverHeard(page: Page, cover?: string | null) {
  const tracks = (await apiJson<{ items: { cover: string | null }[] }>(page, "/tracks?sort=title&limit=30")).items;
  const week = Date.UTC(2026, 10, 30, 3);
  const fixed = {
    theme: { key: "genre:jazz", kind: "genre", name: "Jazz" },
    name: "Noch nie gehört: Jazz",
    description: "Titel aus deiner Bibliothek, die du noch nie gehört hast – diese Woche: Jazz. Jeden Montag neu.",
    cover: cover ?? tracks[0].cover,
    week_start: week,
    next_at: week + 7 * 86_400_000,
    tracks,
  };
  await page.route("**/api/v1/discover/never-heard", (route) => route.fulfill({ json: fixed }));
}

/** The day the pages that suggest seasonal lists are measured on: in the middle of the Christmas
 * lists' season (1 Nov to 27 Dec). The server decides "in season" by its own clock, so the
 * measurement would change on 28 Dec: the lists would no longer be suggested, and the cards, covers
 * and DOM nodes with them. AUDIUM_GATE_DAY (MM-DD) only exists to prove the numbers do not depend on it. */
const MEASURED_DAY = process.env.AUDIUM_GATE_DAY ?? "12-15";

/** Whether MM-DD `day` lies in the season (both ends included; may run over New Year). */
function inSeasonOn(season: { from: string; to: string }, day: string) {
  return season.from <= season.to ? day >= season.from && day <= season.to : day >= season.from || day <= season.to;
}

/** The lists as the server sends them, but with "in season" worked out for MEASURED_DAY. */
async function fixSeason(page: Page) {
  await page.route("**/api/v1/autoplaylists", async (route) => {
    const response = await route.fetch();
    const lists = (await response.json()) as { season?: { from: string; to: string } | null; in_season?: boolean | null }[];
    for (const list of lists) if (list.season) list.in_season = inSeasonOn(list.season, MEASURED_DAY);
    await route.fulfill({ response, json: lists });
  });
}

test("discover", async ({ page }) => {
  await fixSeason(page);
  // The weekly card gets the picture of the first genre's tile. Whether its own picture is one the
  // page loads anyway changes with the week, and with it the number of covers.
  const genres = await apiJson<{ families: { playlist: { cover: string | null } }[] }>(page, "/discover/genres");
  await fixNeverHeard(page, genres.families[0].playlist.cover);
  await measure(page, "discover", { before: blank, act: goto("discover"), ready: (p) => p.locator(".page h1, main h1"), budget_ms: 1500 });
});

test("never heard", async ({ page }) => {
  await fixNeverHeard(page);
  await measure(page, "never-heard", { before: blank, act: goto("discover/never-heard"), ready: (p) => p.locator("main .row .title"), budget_ms: 1500 });
});

test("discover, a decade", async ({ page }) => {
  await fixSeason(page);
  await measure(page, "discover-decade", { before: blank, act: goto("discover/decade/1980"), ready: (p) => p.locator("main a.card"), budget_ms: 1500 });
});

// Settings > Library folders: usable (scan button ready) without waiting for the library counts,
// which the server keeps in memory until the library changes.
test("settings: library folders", async ({ page }) => {
  await scanState(page, "idle"); // a scan the server runs at its start would change the page
  await measure(page, "settings-library", {
    before: blank,
    act: goto("settings/library"),
    ready: (p) => p.getByRole("button", { name: "Jetzt scannen", disabled: false }),
    budget_ms: 1500,
  });
});
