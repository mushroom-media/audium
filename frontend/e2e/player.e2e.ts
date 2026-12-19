// How the player's buttons behave on the pages. The synthetic library has no audio files, so
// playback itself fails; what is checked is the queue: which track is current and its modes.
import { expect, test, type Page } from "@playwright/test";
import { ready, scan } from "./axe";

const barTitle = (page: Page) => page.locator("footer.bar .slide:not([inert]) .title");

async function apiJson<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api/v1${path}`, { headers: { "X-Requested-With": "audium" } });
  expect(res.ok(), path).toBeTruthy();
  return res.json() as Promise<T>;
}

async function twoAlbums(page: Page): Promise<number[]> {
  const albums = await apiJson<{ items: { id: number; track_count: number }[] }>(page, "/albums?limit=50");
  return albums.items
    .filter((a) => a.track_count >= 4)
    .slice(0, 2)
    .map((a) => a.id);
}

test.describe("shuffle button on an album page", () => {
  test("while the album is in the queue it only switches shuffle, the track stays", async ({ page }) => {
    const [album] = await twoAlbums(page);
    await ready(page, `albums/${album}`, "main .row .title");
    const shuffle = page.locator("main").getByRole("button", { name: "Zufällig abspielen", exact: true });
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");

    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    const first = (await page.locator("main .row .title").first().textContent())!.trim();
    await expect(barTitle(page)).toHaveText(first);

    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-pressed", "true");
    await expect(barTitle(page)).toHaveText(first);
    // on shows as a dot under the icon too, not only in the colour
    expect(await shuffle.evaluate((el) => getComputedStyle(el, "::after").content)).not.toBe("none");
    // the player bar shows the same mode
    await expect(page.locator("footer.bar").getByRole("button", { name: "Zufallswiedergabe", exact: true })).toHaveAttribute("aria-pressed", "true");
    // the page's controls only: the bar shows "playback failed" here (no audio files)
    await scan(page, "desktop-album-shuffle-on", "main");

    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");
    await expect(barTitle(page)).toHaveText(first);
  });

  test("on an album that is not playing it starts that album shuffled", async ({ page }) => {
    const [playing, other] = await twoAlbums(page);
    await ready(page, `albums/${playing}`, "main .row .title");
    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    await expect(barTitle(page)).not.toBeEmpty();

    await ready(page, `albums/${other}`, "main .row .title");
    const titles = (await page.locator("main .row .title").allTextContents()).map((s) => s.trim());
    const shuffle = page.locator("main").getByRole("button", { name: "Zufällig abspielen", exact: true });
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");
    await shuffle.click();
    await expect(shuffle).toHaveAttribute("aria-pressed", "true");
    expect(titles).toContain((await barTitle(page).textContent())!.trim());
  });
});

test.describe("title in the player bar", () => {
  const nowPlaying = (page: Page) => page.getByRole("dialog", { name: "Jetzt läuft" });
  const nextFrame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  async function startAlbum(page: Page) {
    const [album] = await twoAlbums(page);
    await ready(page, `albums/${album}`, "main .row .title");
    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    await expect(barTitle(page)).not.toBeEmpty();
  }

  test("on a desktop a click on it does not open Now Playing, the button does", async ({ page }) => {
    await startAlbum(page);
    // with a mouse the title is text, not a second button for the same thing
    await expect(page.locator("footer.bar").getByRole("button", { name: (await barTitle(page).textContent())!.trim(), exact: true })).toHaveCount(0);
    await barTitle(page).click();
    await nextFrame(page);
    await expect(nowPlaying(page)).toHaveCount(0);
    await page.locator("footer.bar").getByRole("button", { name: "Jetzt läuft öffnen" }).click();
    await expect(nowPlaying(page)).toBeVisible();
  });

  test.describe("on a touch tablet, laid out as on a computer", () => {
    test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

    test("a tap on it opens Now Playing", async ({ page }) => {
      await startAlbum(page);
      await barTitle(page).tap();
      await expect(nowPlaying(page)).toBeVisible();
    });

    test("track rows show their actions and number without hovering, also after a tap", async ({ page }) => {
      await ready(page, "library?tab=tracks", "[role=listitem] .title");
      const row = page.locator("[role=listitem] .row").first();
      const more = row.getByRole("button", { name: /^Mehr zu / });
      await expect(more).toHaveCSS("opacity", "1");
      // a tap on its menu (changes nothing on the server) leaves no hover behind: the number stays
      await more.tap();
      await expect(page.getByRole("menu")).toBeVisible();
      // The menu listens for Escape only from the next task on (ContextMenu.svelte), so a key
      // pressed right after it appears can come too early: press again until it closes.
      await expect(async () => {
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toBeHidden({ timeout: 500 });
      }).toPass();
      await expect(row.locator(".num .n")).toBeVisible();
      await expect(more).toHaveCSS("opacity", "1");
    });
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

    test("a tap on it opens Now Playing", async ({ page }) => {
      await startAlbum(page);
      await barTitle(page).tap();
      await expect(nowPlaying(page)).toBeVisible();
    });
  });
});

test.describe("icon buttons on a touch screen", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("keep no circle behind them after a tap; on and off show in the colour", async ({ page }) => {
    const [album] = await twoAlbums(page);
    await ready(page, `albums/${album}`, "main .row .title");
    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    await barTitle(page).tap();
    const np = page.getByRole("dialog", { name: "Jetzt läuft" });
    const shuffle = np.getByRole("button", { name: "Zufallswiedergabe", exact: true });
    const colour = () => shuffle.evaluate((el) => getComputedStyle(el).color);
    const off = await colour();

    await shuffle.tap();
    await expect(shuffle).toHaveAttribute("aria-pressed", "true");
    // a short flash while pressed is fine, nothing that stays
    await expect.poll(() => shuffle.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    expect(await colour()).not.toBe(off);
    // and not only in the colour: a dot under the icon while it is on
    const dot = () =>
      shuffle.evaluate((el) => {
        const d = getComputedStyle(el, "::after");
        return d.content !== "none" && d.display !== "none" && parseFloat(d.width) > 0;
      });
    expect(await dot()).toBe(true);
    await shuffle.tap();
    await expect(shuffle).toHaveAttribute("aria-pressed", "false");
    expect(await dot()).toBe(false);
  });
});

test("with a mouse an icon button still gets its circle on hover", async ({ page }) => {
  await ready(page, "", "footer.bar");
  const queue = page.locator("footer.bar").getByRole("button", { name: "Warteschlange", exact: true });
  await queue.hover();
  await expect.poll(() => queue.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
});

test.describe("back button on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  /** The alpha of a computed colour: rgba(…, a), color(srgb … / a), or 1. */
  const alpha = (c: string) => Number(/[,/]\s*([\d.]+)\)$/.exec(c)?.[1] ?? (c.startsWith("rgba") ? 0 : 1));

  test("is a bubble at the top and nearly opaque as soon as the page scrolls", async ({ page }) => {
    const [album] = await twoAlbums(page);
    await ready(page, `albums/${album}`, "main .row .title");
    const back = page.locator("header.top").getByRole("button", { name: "Zurück", exact: true });
    const bg = () => back.evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect.poll(async () => alpha(await bg())).toBeLessThan(0.5);

    await page
      .locator(".page")
      .first()
      .evaluate((el) => el.scrollTo(0, 40));
    await expect.poll(async () => alpha(await bg())).toBeGreaterThanOrEqual(0.96);
    await scan(page, "phone-album-scrolled", "header.top");
  });
});

test.describe("Now Playing on a phone", () => {
  test.use({ hasTouch: true, isMobile: true });

  async function open(page: Page) {
    const [album] = await twoAlbums(page);
    await ready(page, `albums/${album}`, "main .row .title");
    await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
    // also in landscape, where the bar is laid out as on a computer: a touch screen opens it from the title
    await barTitle(page).tap();
    const np = page.getByRole("dialog", { name: "Jetzt läuft" });
    await expect(np.locator(".controls")).toBeVisible();
    await page.waitForTimeout(300); // the dialog rises in for 0.22 s
    const box = async (sel: string) => (await np.locator(sel).first().boundingBox())!;
    return { np, box };
  }

  for (const size of [
    { width: 375, height: 812 },
    { width: 412, height: 915 },
  ]) {
    test(`${size.width}x${size.height}: the controls sit at the bottom, the cover in the middle above`, async ({ page }) => {
      await page.setViewportSize(size);
      const { box } = await open(page);
      const header = await box(".top"); // its top row (not a <header>, see NowPlaying.svelte)
      const art = await box(".art");
      const info = await box(".info");
      // the last block: the controls, or the error line below them (here playback fails)
      const last = await box(".body > :last-child");
      // no large gap below it (the body keeps 28 px)
      expect(size.height - (last.y + last.height)).toBeLessThanOrEqual(40);
      // the cover is centred between the header and the title
      const above = art.y - (header.y + header.height);
      const below = info.y - (art.y + art.height);
      expect(Math.abs(above - below)).toBeLessThanOrEqual(24);
    });
  }

  for (const size of [
    { width: 360, height: 640 },
    { width: 812, height: 375 },
  ])
    test(`${size.width}x${size.height}: nothing overlaps and everything can be reached`, async ({ page }) => {
      await page.setViewportSize(size);
      const { np, box } = await open(page);
      const art = await box(".art");
      const info = await box(".info");
      expect(art.y + art.height).toBeLessThanOrEqual(info.y);
      await np.getByRole("button", { name: /Wiederholen/ }).scrollIntoViewIfNeeded();
      await expect(np.getByRole("button", { name: /Wiederholen/ })).toBeInViewport();
    });
});

test.describe("edge to edge like the Android app", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  /** The phone's status bar and gesture bar, as the Android app (edge to edge) reports them. */
  async function insets(page: Page, top: number, bottom: number) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom } });
  }

  test("the tab bar keeps its full height above the gesture bar", async ({ page }) => {
    await insets(page, 32, 40);
    await ready(page, "", "nav.tabs a");
    const bar = (await page.locator("nav.tabs").boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(Math.round(bar.y + bar.height)).toBe(viewport.height);
    for (const tab of await page.locator("nav.tabs a").all()) {
      const box = (await tab.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(48); // touch target as usual on Android
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 40 + 0.5); // not under the gesture bar
    }
  });
});

test.describe("shuffle is remembered", () => {
  const barShuffle = (page: Page) => page.locator("footer.bar").getByRole("button", { name: "Zufallswiedergabe", exact: true });
  const playButton = (page: Page) => page.locator("main").getByRole("button", { name: "Abspielen", exact: true });

  async function playlistId(page: Page) {
    return (await apiJson<{ id: number; name: string }[]>(page, "/playlists")).find((p) => p.name === "Perf 2000")!.id;
  }

  test("an album plays in order, the playlist after it shuffled again; it survives a reload", async ({ page }) => {
    const [album] = await twoAlbums(page);
    const playlist = await playlistId(page);
    await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
    // The page's button only switches the setting: nothing starts, "Abspielen" then follows it.
    await page.locator("main").getByRole("button", { name: "Zufällig abspielen", exact: true }).click();
    await playButton(page).click();
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "true");
    await barShuffle(page).click(); // off and on again in the player: remembered as on
    await barShuffle(page).click();
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "true");

    await ready(page, `albums/${album}`, "main .row .title");
    await playButton(page).click();
    const first = (await page.locator("main .row .title").first().textContent())!.trim();
    await expect(barTitle(page)).toHaveText(first); // in album order
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "false");

    await page.reload();
    await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
    await playButton(page).click();
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "true");
  });

  test("the shuffle button of a playlist shows the setting without playing; a click switches it", async ({ page }) => {
    const playlist = await playlistId(page);
    const pageShuffle = page.locator("main").getByRole("button", { name: "Zufällig abspielen", exact: true });
    await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
    await expect(pageShuffle).toHaveAttribute("aria-pressed", "false");
    await pageShuffle.click();
    await expect(pageShuffle).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
    await expect(pageShuffle).toHaveAttribute("aria-pressed", "true");
    await pageShuffle.click(); // off
    await expect(pageShuffle).toHaveAttribute("aria-pressed", "false");
    await playButton(page).click();
    const first = (await page.locator("[role=listitem] .title").first().textContent())!.trim();
    await expect(barTitle(page)).toHaveText(first); // in order
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("switched on in the player during an album, off again: the playlist follows", async ({ page }) => {
    const [album] = await twoAlbums(page);
    const playlist = await playlistId(page);
    await ready(page, `albums/${album}`, "main .row .title");
    await playButton(page).click();
    await expect(barTitle(page)).not.toBeEmpty();
    await barShuffle(page).click();
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "true");

    await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
    await playButton(page).click();
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "true");

    await barShuffle(page).click(); // off
    await ready(page, `albums/${album}`, "main .row .title");
    await playButton(page).click();
    await ready(page, `playlists/${playlist}`, "[role=listitem] .title");
    await playButton(page).click();
    const first = (await page.locator("[role=listitem] .title").first().textContent())!.trim();
    await expect(barTitle(page)).toHaveText(first); // in order
    await expect(barShuffle(page)).toHaveAttribute("aria-pressed", "false");
  });
});
