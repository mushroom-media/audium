// The checks of ui.e2e.ts for the important dialogs and menus, on every screen: opened with the
// keyboard, the focus goes in and stays in (Tab, or the arrow keys in a menu), each element shows
// its focus and is not hidden, nothing is cut off or moves, axe finds nothing, no console error or
// failed request, and Escape closes it and gives the focus back to what opened it (WCAG 2.4.3).
// A new dialog goes into DIALOGS.
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { axeFindings, ready } from "./axe";
import { scanState } from "./scan";
import { apiJson, libraryIds, NARROW, otherDevice, PAGES, SCREENS, type Ids } from "./pages";
import { layout, moving, tabWalk, unreachable, watchErrors } from "./ui";

interface Dialog {
  name: string;
  /** Where it opens: a path, given the library's ids. */
  path: (ids: Ids) => string;
  ready: string;
  /** Pins what the server answers differently each time, before the page opens. */
  fixed?: (page: Page) => Promise<unknown>;
  /** What has to happen first (a track playing, a fixed answer of the server). */
  prepare?: (page: Page) => Promise<unknown>;
  opener: (page: Page) => Locator;
  /** The open dialog or menu, as a CSS selector (axe and the layout check look only inside). */
  dialog: string;
  /** A menu is walked with the arrow keys, a dialog with Tab. */
  menu?: boolean;
  /** Only on these screens (where its opener is). */
  screens?: string[];
  /** Requests that fail on purpose here: the synthetic library has no audio files to play. */
  ignore?: RegExp;
}

const pagePath = (name: string) => PAGES.find((p) => p.name === name)!;
const playAlbum = async (page: Page) => {
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await expect(page.locator("footer.bar .slide:not([inert]) .title")).not.toBeEmpty();
};
const NO_AUDIO = /\/(stream|audio)\b|playback|Wiedergabe|media/i;
/** The devices of earlier tests' closed pages stay in the list for a grace period (20 s,
 * api/devices.py) and then leave it. Leaving while the picker is walked with Tab took the focused
 * row with it, depending on timing: wait until all listed devices are connected. */
const devicesSettled = (page: Page) =>
  expect.poll(async () => (await apiJson<{ online: boolean }[]>(page, "/devices")).filter((d) => !d.online).length, { timeout: 40_000 }).toBe(0);

const DIALOGS: Dialog[] = [
  {
    ...pagePath("library-tracks"),
    name: "track-menu",
    opener: (page) => page.getByRole("button", { name: /^Mehr zu / }).first(),
    dialog: "[role=menu]",
    menu: true,
  },
  {
    ...pagePath("album"),
    name: "album-menu",
    opener: (page) =>
      page
        .locator("main header, main .head, main")
        .getByRole("button", { name: /^Mehr zu / })
        .first(),
    dialog: "[role=menu]",
    menu: true,
  },
  {
    // The artist's page has the "…" button too (its menu has the entry "Info").
    ...pagePath("artist"),
    name: "artist-menu",
    opener: (page) => page.locator("main").getByRole("button", { name: /^Mehr zu / }),
    dialog: "[role=menu]",
    menu: true,
  },
  {
    ...pagePath("home"),
    name: "new-playlist",
    // the start page's button: the one in the sidebar is not there on phones
    opener: (page) => page.locator("main").getByRole("button", { name: "Neu", exact: true }),
    dialog: "dialog[open]",
  },
  {
    // Its second step (the review of a file) is in import-playlist.e2e.ts.
    ...pagePath("playlists"),
    name: "import-playlist",
    opener: (page) => page.locator("main").getByRole("button", { name: "Importieren", exact: true }),
    dialog: "dialog[open]",
  },
  {
    ...pagePath("album"),
    name: "now-playing",
    prepare: playAlbum,
    // on phones the title in the player bar is the button
    opener: (page) =>
      page.getByRole("button", { name: "Jetzt läuft öffnen" }).or(page.locator("footer.bar .slide:not([inert]) button.title")).filter({ visible: true }),
    dialog: "[role=dialog]",
    ignore: NO_AUDIO,
  },
  {
    ...pagePath("album"),
    name: "device-picker",
    prepare: async (page) => (await playAlbum(page), await devicesSettled(page)),
    // in the player bar; phones open it from "now playing" (opened there the same way, as a Modal)
    opener: (page) => page.locator("footer.bar").getByRole("button", { name: "Gerät steuern" }),
    screens: ["desktop", "desktop-dark"],
    dialog: "dialog[open]",
    ignore: NO_AUDIO,
  },
  {
    name: "connect-app",
    path: () => "settings/apps",
    ready: "h1:visible", // on phones the list of sections (its h1) is hidden there
    opener: (page) => page.getByRole("button", { name: "App verbinden" }),
    dialog: "dialog[open]",
  },
  {
    name: "create-account",
    path: () => "settings/users",
    ready: "h1:visible", // on phones the list of sections (its h1) is hidden there
    opener: (page) => page.getByRole("button", { name: "Konto anlegen" }),
    dialog: "dialog[open]",
  },
  {
    name: "choose-folder",
    path: () => "settings/library",
    ready: ".tiles",
    fixed: (page) => scanState(page, "idle"),
    // The CI container has no /music: the dialog gets a fixed listing.
    prepare: (page) =>
      page.route("**/api/v1/admin/browse*", (route) =>
        route.fulfill({
          json: {
            path: "/music",
            parent: null,
            root_id: null,
            folders: [
              { name: "main", path: "/music/main", root_id: null },
              { name: "nas", path: "/music/nas", root_id: null },
            ],
          },
        }),
      ),
    opener: (page) => page.getByRole("button", { name: "Ordner hinzufügen" }),
    dialog: "dialog[open]",
  },
  {
    // The admin's cover of an auto-playlist (for everybody): on a decade's first playlist (no mix).
    ...pagePath("discover-decade"),
    name: "auto-playlist-cover",
    prepare: async (page) => {
      await page.locator("main a.card").first().click();
      await page.locator("main h1").waitFor();
    },
    opener: (page) => page.locator("main").getByRole("button", { name: "Cover ändern", exact: true }),
    dialog: "dialog[open]",
  },
  {
    name: "reset-server",
    path: () => "settings/reset",
    ready: "h1:visible", // on phones the list of sections (its h1) is hidden there
    opener: (page) => page.locator("main").getByRole("button", { name: "Zurücksetzen …" }),
    dialog: "dialog[open]",
  },
];

let other: BrowserContext;
test.beforeAll(async ({ browser }, info) => {
  other = await otherDevice(browser, info.project.use.baseURL);
});
test.afterAll(() => other?.close());

const inside = (page: Page, selector: string) => page.evaluate((s) => !!document.activeElement?.closest(s), selector);

for (const screen of [...SCREENS, NARROW]) {
  test.describe(`dialogs, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme, reducedMotion: "reduce" });

    for (const d of DIALOGS.filter((d) => !d.screens || d.screens.includes(screen.name))) {
      test(d.name, async ({ page }) => {
        const ids = await libraryIds(page);
        await d.fixed?.(page);
        await ready(page, d.path(ids), d.ready);
        await d.prepare?.(page);
        const errors = watchErrors(page);
        const opener = d.opener(page);
        await opener.focus();
        await page.keyboard.press("Enter");
        await expect(page.locator(d.dialog).first()).toBeVisible();
        await expect.poll(() => inside(page, d.dialog), { message: "the focus goes into it" }).toBe(true);
        await errors.settle();

        const problems: Record<string, string[]> = {
          motion: await moving(page),
          layout: await layout(page, d.dialog),
          unreachable: await unreachable(page, d.dialog),
          axe: await axeFindings(page, d.dialog),
          keyboard: (await tabWalk(page, { max: 40, inside: true, key: d.menu ? "ArrowDown" : "Tab" })).findings,
        };
        await page.keyboard.press("Escape");
        await expect(page.locator(d.dialog)).toHaveCount(0);
        const back = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120) ?? "nothing");
        if (!(await opener.evaluate((el) => el === document.activeElement)))
          problems.focusReturn = [`after Escape the focus is on ${back}, not on what opened it`];
        problems.console = errors.stop().filter((e) => !d.ignore?.test(e));
        expect(Object.fromEntries(Object.entries(problems).filter(([, v]) => v.length))).toEqual({});
      });
    }
  });
}
