// "Now playing" has the blurred cover behind its texts and controls (WCAG 1.4.3 and 1.4.11).
// axe cannot judge contrast over pictures, so it is measured here: the page is photographed with
// its texts and icons hidden, and each one's colour (mixed with what is behind it as far as alpha
// and opacity let it through) is held against every pixel behind it; of the bars one point of each
// part is measured. The covers are served by the test: white and black are the extremes, any other
// cover lies between.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { apiJson, otherDevice } from "./pages";

const COVERS = { white: "#ffffff", black: "#000000", yellow: "#ffff00", red: "#ff0000", blue: "#0000ff", green: "#00ff00" };

const SCREENS = [
  { name: "desktop dark", colorScheme: "dark", viewport: { width: 1440, height: 900 }, phone: false },
  { name: "desktop light", colorScheme: "light", viewport: { width: 1440, height: 900 }, phone: false },
  { name: "phone dark", colorScheme: "dark", viewport: { width: 390, height: 844 }, phone: true },
  { name: "phone light", colorScheme: "light", viewport: { width: 390, height: 844 }, phone: true },
] as const;

/** --bg of each theme: shows that the theme the case is named after is the one measured. */
const BACKGROUND = { dark: "rgb(17, 18, 20)", light: "rgb(251, 250, 247)" };

/** Text needs 4.5:1, icons and controls 3:1. */
const TEXT: [string, string][] = [
  ["source kind", ".source .label"],
  ["source name", ".source .name"],
  ["remote device", ".source .remote"],
  ["title", "h2"],
  ["artist", ".artist a"],
  ["album", "a.album"],
  ["times", ".times span"],
  ["error", ".error"],
];
const CONTROLS: [string, string][] = [
  ["top buttons", ".top .icon-btn"],
  ["heart and more", ".info .icon-btn"],
  ["shuffle, previous, next, repeat", ".controls .icon-btn"],
  ["play button", ".playpause"],
  ["mute", ".volume .icon-btn"],
];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Probe {
  name: string;
  min: number;
  color: string;
  /** Of the element and everything around it, multiplied. */
  opacity: number;
  box: Box;
}

/** Lowest contrast of each probe's colour against the pixels of the screenshot in its box, and
 * the colours at single points (the slider's bar). */
function measure(page: Page, png: Buffer, probes: Probe[], points: { x: number; y: number }[] = []) {
  return page.evaluate(
    async ({ data, probes, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      const lum = (rgb: ArrayLike<number>) => {
        const [r, g, b] = [0, 1, 2].map((i) => {
          const c = rgb[i] / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      // a computed colour as [r, g, b, alpha], channels 0 to 255
      const parse = (color: string): number[] => {
        const n = color.match(/-?[\d.]+(e-?\d+)?/g)?.map(Number) ?? [];
        if (/^rgba?\(/.test(color)) return [n[0], n[1], n[2], n[3] ?? 1];
        if (color.startsWith("color(srgb ")) return [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1];
        throw new Error(`unknown colour ${color}`);
      };
      const worst = probes.map((p) => {
        const [r, g, b, a] = parse(p.color);
        const alpha = a * p.opacity;
        const pixels = ctx.getImageData(Math.floor(p.box.x), Math.floor(p.box.y), Math.ceil(p.box.width), Math.ceil(p.box.height)).data;
        let low = Infinity;
        for (let i = 0; i < pixels.length; i += 4) {
          if (!pixels[i + 3]) continue; // outside the screenshot
          const behind = pixels.subarray(i, i + 3);
          const seen = [r, g, b].map((c, k) => alpha * c + (1 - alpha) * behind[k]);
          low = Math.min(low, ratio(lum(seen), lum(behind)));
        }
        return low === Infinity ? 0 : low; // nothing measured is not a pass
      });
      const at = points.map((p) => lum(ctx.getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data));
      return { worst, at };
    },
    { data: png.toString("base64"), probes, points },
  );
}

/** Opens "Now playing" with a paused track of an album, a third of it played, shuffle and repeat on. */
async function open(page: Page) {
  const album = (await apiJson<{ items: { id: number; title: string }[] }>(page, "/albums?limit=1")).items[0];
  const { tracks } = await apiJson<{ tracks: Record<string, unknown>[] }>(page, `/albums/${album.id}`);
  await page.addInitScript(
    ({ tracks, album }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      const length = Number(tracks[0].duration_ms) / 1000;
      localStorage.setItem(
        "audium.player",
        JSON.stringify({
          tracks,
          pos: 0,
          shuffle: true,
          repeat: "all",
          position: length * 0.4,
          volume: 0.5,
          source: { kind: "Album", name: album.title, path: `albums/${album.id}` },
        }),
      );
    },
    { tracks: tracks.map((t) => ({ ...t, cover: "contrast" })), album },
  );
}

const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

test.use({ serviceWorkers: "block" });

for (const screen of SCREENS) {
  test.describe(`Now playing, ${screen.name}`, () => {
    test.use({ viewport: screen.viewport, colorScheme: screen.colorScheme, hasTouch: screen.phone, isMobile: screen.phone });

    // "Gerät steuern" is only there while another device is online
    let other: BrowserContext;
    test.beforeAll(async ({ browser, baseURL }) => {
      other = await otherDevice(browser, baseURL);
    });
    test.afterAll(() => other?.close());

    for (const [cover, colour] of Object.entries(COVERS)) {
      test(`contrast over a ${cover} cover`, async ({ page }) => {
        // no movement: the backdrop stands still and is there at once
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.route("**/covers/**", (route) =>
          route.fulfill({
            contentType: "image/svg+xml",
            body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${colour}"/></svg>`,
          }),
        );
        await open(page);
        await page.goto("./");
        await expect(page.locator("footer.bar .slide:not([inert]) .title")).not.toBeEmpty({ timeout: 30_000 });
        await page.keyboard.press("n");
        const np = page.getByRole("dialog", { name: "Jetzt läuft" });
        await expect(np).toHaveCSS("background-color", BACKGROUND[screen.colorScheme]);
        await expect(np.getByRole("button", { name: "Gerät steuern" })).toBeVisible();
        await expect(np.locator(".backdrop .layer").first()).toBeAttached();
        await expect.poll(() => np.locator(".art img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
        // the background images are loaded and painted
        await page.evaluate(async () => {
          const image = new Image();
          image.src = document.querySelector<HTMLElement>(".np .layer")!.style.backgroundImage.slice(5, -2);
          await image.decode();
        });
        await expect.poll(() => np.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length)).toBe(0);
        // The reduced-motion rule leaves transitions of a moment: without them a focus ring has its
        // colour and hidden content is gone as soon as it is asked for.
        await page.addStyleTag({ content: ".np, .np *, .np *::before, .np *::after { transition: none !important; }" });
        // The line about another device and the error line need a second device or a failing
        // stream; with the classes of their neighbours they get the same styles.
        await np.evaluate((el) => {
          const add = (parent: string, tag: string, name: string, text: string) => {
            const at = el.querySelector(parent)!;
            const line = document.createElement(tag);
            line.className = [name, ...[...at.classList].filter((c) => c.startsWith("svelte-"))].join(" ");
            line.textContent = text;
            at.append(line);
          };
          add(".source", "span", "remote", "Auf Wohnzimmer");
          add(".body", "p", "error", "Wiedergabe fehlgeschlagen.");
        });

        await page.evaluate(() => {
          (window as unknown as { seenOpacity: (el: Element | null) => number }).seenOpacity = (el) => {
            let opacity = 1;
            for (; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
            return opacity;
          };
        });

        // the focus ring of each control, reached with Tab
        const rings: Probe[] = [];
        for (let i = 0; i < 20; i++) {
          await page.keyboard.press("Tab");
          const ring = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement;
            const s = getComputedStyle(el);
            const { x, y, width, height } = el.getBoundingClientRect();
            const name = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName;
            const again = !!el.dataset.tabbed;
            el.dataset.tabbed = "1";
            const opacity = (window as unknown as { seenOpacity: (el: Element) => number }).seenOpacity(el);
            return {
              name,
              again,
              style: s.outlineStyle,
              line: parseFloat(s.outlineWidth),
              color: s.outlineColor,
              opacity,
              box: { x: x - 4, y: y - 4, width: width + 8, height: height + 8 },
            };
          });
          if (ring.again) break;
          expect(ring.style, `focus ring of ${ring.name}`).not.toBe("none");
          expect(ring.line, `focus ring of ${ring.name}`).toBeGreaterThanOrEqual(2);
          rings.push({ name: `focus ring: ${ring.name}`, min: 3, color: ring.color, opacity: ring.opacity, box: ring.box });
        }
        expect(rings.length).toBeGreaterThan(8);
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());

        const probes: Probe[] = [...rings];
        for (const [list, min] of [
          [TEXT, 4.5],
          [CONTROLS, 3],
        ] as const) {
          for (const [name, selector] of list) {
            const found = await np.locator(selector).evaluateAll((els) =>
              els
                .filter((el) => (el as HTMLElement).offsetParent !== null && !(el as HTMLButtonElement).disabled)
                .map((el) => {
                  // the play button is a filled circle: its fill is what has to stand out; of the
                  // other buttons it is the icon
                  const fill = el.classList.contains("playpause");
                  const shown = fill ? el : (el.querySelector("svg") ?? el);
                  const s = getComputedStyle(shown);
                  const { x, y, width, height } = el.getBoundingClientRect();
                  const opacity = (window as unknown as { seenOpacity: (el: Element) => number }).seenOpacity(shown);
                  return { color: fill ? s.backgroundColor : s.color, opacity, box: { x, y, width, height } };
                }),
            );
            if (!(screen.phone && name === "mute")) expect(found.length, name).toBeGreaterThan(0);
            for (const f of found) probes.push({ name, min, ...f });
          }
        }

        const sliders = await np.locator("input[type=range]").evaluateAll((els) =>
          els
            .filter((el) => (el as HTMLElement).offsetParent !== null)
            .map((el) => {
              const { x, y, width, height } = el.getBoundingClientRect();
              return {
                name: el.getAttribute("aria-label")!,
                x,
                y: y + height / 2,
                width,
                p: parseFloat((el as HTMLElement).style.getPropertyValue("--p")) / 100,
              };
            }),
        );
        expect(sliders.length).toBe(screen.phone ? 1 : 2);
        await expect(np.locator(".top .icon-btn")).toHaveCount(3);

        // Only what is in the screenshot is measured: everything has to be in the window, and the
        // view unscrolled, so the boxes taken while tabbing still hold.
        expect(await np.evaluate((el) => el.scrollTop)).toBe(0);
        const { width, height } = screen.viewport;
        const outside = [
          ...probes.map((p) => ({ name: p.name, ...p.box })),
          ...sliders.map((s) => ({ name: s.name, x: s.x, y: s.y, width: s.width, height: 1 })),
        ].filter((b) => !(b.width > 0 && b.height > 0 && b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height));
        expect(outside, "not (wholly) in the window").toEqual([]);
        // one point in the played part of each bar and one in the rest
        const points = sliders.flatMap((s) => {
          expect(s.p).toBeGreaterThan(0.1);
          return [
            { x: s.x + (s.width * s.p) / 2, y: s.y },
            { x: s.x + (s.width * (1 + s.p)) / 2, y: s.y },
          ];
        });
        const bars = await measure(page, await page.screenshot(), [], points);

        const hidden = await page.addStyleTag({
          content: ".np .top *, .np .info *, .np .times *, .np .controls *, .np .volume *, .np .seek input, .np .error { visibility: hidden !important; }",
        });
        const behind = await page.screenshot();
        const { worst, at } = await measure(page, behind, probes, points);
        await hidden.evaluate((el) => el.remove());

        const results = new Map<string, { got: number; min: number }>();
        const add = (name: string, got: number, min: number) => {
          if (got < (results.get(name)?.got ?? 99)) results.set(name, { got, min });
        };
        probes.forEach((p, i) => add(p.name, worst[i], p.min));
        sliders.forEach((s, i) => {
          const [filled, rest] = [bars.at[2 * i], bars.at[2 * i + 1]];
          add(`${s.name}: played part / rest of the bar`, ratio(filled, rest), 3);
          add(`${s.name}: played part / background`, ratio(filled, at[2 * i]), 3);
          add(`${s.name}: rest of the bar / background`, ratio(rest, at[2 * i + 1]), 3);
        });
        console.log(`${screen.name}, ${cover}: ${[...results].map(([n, r]) => `${n} ${r.got.toFixed(2)}`).join(" | ")}`);
        const tooLow = [...results].filter(([, r]) => r.got < r.min).map(([n, r]) => `${n}: ${r.got.toFixed(2)} < ${r.min}`);
        expect(tooLow).toEqual([]);
      });
    }
  });
}
