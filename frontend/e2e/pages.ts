// The pages and screens every page-wide check runs on (a11y.e2e.ts, ui.e2e.ts). A new page goes
// here once and gets all of them: the axe scan, console and network, structure, keyboard and layout.
import type { Browser, Page } from "@playwright/test";
import { scanState } from "./scan";

export interface Screen {
  name: string;
  viewport: { width: number; height: number };
  colorScheme: "light" | "dark";
}

export const SCREENS: Screen[] = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
  { name: "phone", viewport: { width: 390, height: 844 }, colorScheme: "light" },
];

/** WCAG 1.4.10 (reflow): 320 CSS px wide, the narrowest a page has to work at. */
export const NARROW: Screen = { name: "narrow", viewport: { width: 320, height: 640 }, colorScheme: "light" };

/** The ids of the synthetic library's fixed worst cases the pages show. */
export interface Ids {
  artist: number;
  album: number;
  playlist: number;
}

export interface AppPage {
  name: string;
  path: (ids: Ids) => string;
  /** Shown once the page has its content. */
  ready: string;
  /** Pins what the server answers differently from one moment to the next, before the page opens. */
  fixed?: (page: Page) => Promise<unknown>;
}

/** The artist answered with genres and a country from MusicBrainz, as after Einstellungen > Schnittstellen: one genre with a genre page, two without. */
async function withGenres(page: Page) {
  await page.route(/\/api\/v1\/artists\/\d+$/, async (route) => {
    const response = await route.fetch();
    const genres = [
      { name: "Indie Rock", votes: 12, auto_id: 1 },
      { name: "Post-Punk", votes: 5, auto_id: null },
      { name: "Shoegaze", votes: 3, auto_id: null },
    ];
    await route.fulfill({ response, json: { ...(await response.json()), genres, country: "SE", country_source: "musicbrainz" } });
  });
}

/** Every page of the web UI, logged in as the synthetic library's user. */
export const PAGES: AppPage[] = [
  { name: "home", path: () => "./", ready: ".page h1" },
  { name: "library-tracks", path: () => "library?tab=tracks", ready: "[role=listitem] .title" },
  { name: "library-albums", path: () => "library?tab=albums", ready: "a[href*='albums/']" },
  { name: "library-artists", path: () => "library?tab=artists", ready: "a[href*='artists/']" },
  { name: "album", path: (ids) => `albums/${ids.album}`, ready: "h1" },
  { name: "artist", path: (ids) => `artists/${ids.artist}`, ready: "h1" },
  // The synthetic library has no MusicBrainz data: this one is shown with three genres (one links to a genre page) and a country.
  { name: "artist-genres", path: (ids) => `artists/${ids.artist}`, ready: ".genres a", fixed: withGenres },
  { name: "playlist", path: (ids) => `playlists/${ids.playlist}`, ready: "[role=listitem] .title" },
  { name: "playlists", path: () => "playlists", ready: "h1" },
  { name: "search", path: () => "search?q=Heavy", ready: "a[href*='albums/']" },
  { name: "discover", path: () => "discover", ready: "h1" },
  { name: "genres", path: () => "genres", ready: "h1" },
  { name: "audiobooks", path: () => "audiobooks", ready: "h1" },
  { name: "never-heard", path: () => "discover/never-heard", ready: "main .row .title" },
  { name: "discover-decade", path: () => "discover/decade/1980", ready: "main a.card" },
  { name: "discover-group", path: () => "discover/group/genre-decades", ready: "main a.card" },
  { name: "profile", path: () => "profile", ready: "h1" },
  { name: "favorites", path: () => "favorites", ready: "h1, .empty" },
  { name: "settings", path: () => "settings", ready: "h1" },
  { name: "settings-library", path: () => "settings/library", ready: ".tiles", fixed: (page) => scanState(page, "idle") },
  { name: "settings-playback", path: () => "settings/playback", ready: "input[type=range]" },
];

export async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  if (!res.ok()) throw new Error(`${path}: ${res.status()}`);
  return res.json() as Promise<T>;
}

/** Another device of the same user, online while a file's tests run: "Gerät steuern" then always
 * shows (in the player bar and "now playing"), whichever devices earlier tests left online for a
 * moment. Call in test.beforeAll; close the context it returns in test.afterAll. */
export async function otherDevice(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ baseURL, storageState: "e2e/.results/state.json", locale: "de-DE" });
  const page = await context.newPage();
  await page.goto("./");
  await page.locator(".page h1").first().waitFor({ timeout: 30_000 });
  return context;
}

/** The artist with 400 albums, one of its albums and the playlist of 2,000 tracks. */
export async function libraryIds(page: Page): Promise<Ids> {
  const artist = (await apiJson<{ items: { id: number }[] }>(page, "/artists?q=Perf%20Heavy%20Artist&limit=1")).items[0].id;
  const album = (await apiJson<{ items: { id: number }[] }>(page, `/albums?artist_id=${artist}&limit=1`)).items[0].id;
  const playlist = (await apiJson<{ id: number; name: string }[]>(page, "/playlists")).find((p) => p.name === "Perf 2000")!.id;
  return { artist, album, playlist };
}
