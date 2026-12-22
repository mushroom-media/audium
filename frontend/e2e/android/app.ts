// The app under test: the debug build of the Android app (app/), installed by run.mjs, its WebView
// driven over ADB (`_android`, Chrome DevTools protocol). Each test starts it with no data, so no
// test depends on another. Taps and swipes go through Android's own input (`cmd input`), as a
// finger would, not through the page: what the WebView makes of them is part of the test.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { _android, expect, test as base, type AndroidDevice, type Locator, type Page } from "@playwright/test";
import { topInsets, type TopInsets } from "./insets";
import { PASSWORD, PORT, SERVER, SERVER_PORT, USER } from "./server.mjs";

export const PKG = "io.github.mushroommedia.audium";
const ADB = process.env.AUDIUM_E2E_ADB ?? "adb";

/** adb for the device under test, for what Playwright's AndroidDevice has no call for. */
export function adb(device: AndroidDevice, ...args: string[]): string {
  return execFileSync(ADB, ["-s", device.serial(), ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
}

/** The app's network to the test server: `adb reverse` brings the app's requests to this relay on
 * the host, which passes them on to the container. Cut, it drops every open connection and
 * refuses new ones. Only removing the `adb reverse` rule was not enough: connections the WebView
 * kept open went on reaching the server. */
export class Link {
  #server: Server;
  #open = new Set<Socket>();
  #up = true;

  constructor() {
    this.#server = createServer((app) => {
      if (!this.#up) return app.destroy();
      const server = createConnection(SERVER_PORT, "127.0.0.1");
      for (const s of [app, server]) {
        this.#open.add(s);
        s.on("close", () => this.#open.delete(s));
        s.on("error", () => (app.destroy(), server.destroy()));
      }
      app.pipe(server).pipe(app);
    });
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => this.#server.once("error", reject).listen(PORT, "127.0.0.1", resolve));
  }

  cut() {
    this.#up = false;
    for (const s of this.#open) s.destroy();
  }

  restore() {
    this.#up = true;
  }

  close(): Promise<void> {
    this.cut();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }
}

export interface App {
  page: Page;
}

export const test = base.extend<{ app: App }, { device: AndroidDevice; link: Link }>({
  device: [
    async ({}, use) => {
      const serial = process.env.ANDROID_SERIAL;
      const devices = await _android.devices({ omitDriverInstall: true });
      const device = serial ? devices.find((d) => d.serial() === serial) : devices[0];
      if (!device) throw new Error("no Android device: start the tests with `npm run e2e:android` (run.mjs)");
      await use(device);
      await device.close();
    },
    { scope: "worker" },
  ],

  link: [
    async ({ device }, use) => {
      const link = new Link();
      await link.listen();
      adb(device, "reverse", `tcp:${PORT}`, `tcp:${PORT}`);
      await use(link);
      await link.close();
    },
    { scope: "worker" },
  ],

  app: async ({ device, link }, use, testInfo) => {
    online(device, link);
    await device.shell(`am force-stop ${PKG}`);
    await device.shell(`pm clear ${PKG}`);
    // Android 13+ would ask for it at the first playback, a system dialog over the app.
    await device.shell(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    adb(device, "logcat", "-c");
    await device.shell(`am start -W -n ${PKG}/.MainActivity`);
    // The first start after the emulator booted takes long (the WebView sets itself up).
    const webView = await device.webView({ pkg: PKG, timeout: 120_000 });
    await pageTarget(device, webView.pid());
    await use({ page: await webView.page() });
    if (testInfo.status !== testInfo.expectedStatus) {
      // What the screen showed, system dialogs included (the page's own screenshot cannot).
      await device.screenshot({ path: testInfo.outputPath("screen.png") }).catch(() => {});
      try {
        writeFileSync(testInfo.outputPath("logcat.txt"), adb(device, "logcat", "-d"));
      } catch {
        /* the device is gone */
      }
    }
    online(device, link);
    await device.shell(`am force-stop ${PKG}`);
  },
});

export { expect };

/** Waits until the WebView's DevTools list the app's page. `webView.page()` connects as soon as
 * the DevTools socket exists; connected before the page is there, it waited forever (about one
 * start in three on the emulator), and it has no timeout of its own. */
async function pageTarget(device: AndroidDevice, pid: number) {
  const forward = () => adb(device, "forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`);
  let port = forward();
  let seen = "nothing";
  try {
    await expect
      .poll(
        async () => {
          const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) }).catch((e) => String(e));
          if (typeof res === "string" || !res.ok) {
            seen = typeof res === "string" ? res : `HTTP ${res.status}`;
            // A forward made before the socket was there can stay dead ("fetch failed" for the
            // whole wait, once on an offline test's start): make it again.
            adb(device, "forward", "--remove", `tcp:${port}`);
            port = forward();
            return false;
          }
          const targets: { type: string; url: string }[] = await res.json();
          seen = JSON.stringify(targets.map((t) => `${t.type} ${t.url}`));
          return targets.some((t) => t.type === "page" && t.url.startsWith("http://tauri.localhost/"));
        },
        { message: "the app's page in the WebView", timeout: 90_000 },
      )
      .toBe(true);
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : e}\nDevTools last listed: ${seen}`, { cause: e });
  } finally {
    adb(device, "forward", "--remove", `tcp:${port}`);
  }
}

/** What the page wrote to the console since the app started, at `level` and above (E: errors,
 * uncaught ones included; W: warnings and errors). From Android's log (Tauri writes the WebView's
 * console there), so also what came before Playwright was connected. */
export function consoleLines(device: AndroidDevice, level: "E" | "W"): string[] {
  return adb(device, "logcat", "-d", "-v", "raw", "-s", `Tauri/Console:${level}`)
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith("-----"));
}

export const consoleErrors = (device: AndroidDevice) => consoleLines(device, "E");

/** Sends the form the way the keyboard's action key does. A tap on the button is not an option
 * here: with the keyboard open, Android scrolls the page, and Playwright's tap then lands on
 * whatever lies at the button's old place (the sign-in page is taller than the screen since the
 * device's music got its button, so it scrolls). The focus stays on the last field. */
export async function submit(page: Page) {
  await page.keyboard.press("Enter");
}

/** Logs in to the test server as a user would, in German (the language the tests read). The first
 * start opens the welcome assistant (welcome.android.ts); the tests that are not about it skip it. */
export async function login(page: Page) {
  await page.getByLabel("Sprache / Language").selectOption("de");
  await page.getByRole("button", { name: "Überspringen" }).click();
  await page.getByLabel("Server").fill(SERVER);
  await page.getByLabel("Benutzername").fill(USER);
  await page.getByLabel("Passwort").fill(PASSWORD);
  await submit(page);
  await expect(page.locator("nav.tabs a").first()).toBeVisible();
}

/** Goes to a page of the app through its own router, as a link in the page would. */
export async function go(page: Page, path: string) {
  await page.evaluate((p) => {
    const a = document.createElement("a");
    a.href = p;
    document.body.append(a);
    a.click();
    a.remove();
  }, path);
}

/** Downloads the first album of the library for offline, through its page's button (Android has
 * it next to "play"), and waits until all of it is there. Returns the album's title. */
export async function downloadAlbum(page: Page): Promise<string> {
  await go(page, "/library?tab=albums");
  const card = page.locator("main a.card").first();
  await expect(card).toBeVisible();
  const title = (await card.getAttribute("title"))!;
  await card.click();
  await expect(page.locator("main h1", { hasText: title })).toBeVisible();
  const button = page.locator("main").getByRole("button", { name: "Herunterladen" });
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("main [role=status]", { hasText: "Heruntergeladen" })).toHaveCount(1, { timeout: 60_000 });
  return title;
}

/** The point of the screen (device pixels) at the centre of `locator`, or `position` CSS pixels
 * from its top left corner. The WebView fills the screen (edge to edge), so CSS pixels times the
 * device pixel ratio. */
async function screenPoint(locator: Locator, position?: { x: number; y: number }) {
  await expect(locator).toBeVisible();
  // At rest first: a page lays itself out once more after it is shown (the library's floating
  // head sizes a spacer one frame late), and a point taken before that lands on the wrong spot.
  await locator.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        let last = "";
        let still = 0;
        const frame = () => {
          const r = el.getBoundingClientRect();
          const now = `${r.x},${r.y},${r.width},${r.height}`;
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= 5) resolve();
          else requestAnimationFrame(frame);
        };
        frame();
      }),
  );
  const box = (await locator.boundingBox())!;
  const ratio = await locator.page().evaluate(() => devicePixelRatio);
  const at = position ?? { x: box.width / 2, y: box.height / 2 };
  return { x: Math.round((box.x + at.x) * ratio), y: Math.round((box.y + at.y) * ratio), ratio };
}

/** A finger tap on the screen at the centre of `locator`. */
export async function tap(device: AndroidDevice, locator: Locator) {
  const { x, y } = await screenPoint(locator);
  await device.shell(`input tap ${x} ${y}`);
}

/** A finger swipe from the centre of `locator`, `dx` CSS pixels sideways, in 12 steps. Each step
 * its own touch event, so the finger is where it ends before it lifts: `input swipe` ran on a
 * clock, and on a slow emulator its last moves were lost and the finger lifted far from them. */
export async function swipe(device: AndroidDevice, locator: Locator, dx: number) {
  const { x, y, ratio } = await screenPoint(locator);
  const steps = 12;
  const at = (i: number) => `${Math.round(x + (dx * ratio * i) / steps)} ${y}`;
  const events = [`DOWN ${at(0)}`, ...Array.from({ length: steps }, (_, i) => `MOVE ${at(i + 1)}`), `UP ${at(steps)}`];
  await device.shell(events.map((e) => `cmd input motionevent ${e}`).join("; "));
}

/** A finger held on `locator` (its centre, or `position`) until Android takes it for a long
 * press. */
export async function longPress(device: AndroidDevice, locator: Locator, position?: { x: number; y: number }) {
  const { x, y, ratio } = await screenPoint(locator, position);
  // The finger must land on the element: a list that reorders or a page that moves between the
  // measuring and the press would hand the press to another element, and then nothing opens.
  const target = await locator.elementHandle();
  await expect
    .poll(() => target!.evaluate((el, [px, py]) => el.contains(document.elementFromPoint(px, py)), [x / ratio, y / ratio]), {
      message: "the element lies under the point where the finger will be held",
    })
    .toBe(true);
  await device.shell(`cmd input motionevent DOWN ${x} ${y}; sleep 1; cmd input motionevent UP ${x} ${y}`);
}

/** The status bar and the camera cutout, as the system lays them out now (device pixels). */
export async function screenTop(device: AndroidDevice): Promise<TopInsets> {
  return topInsets((await device.shell("dumpsys window")).toString());
}

/** No network: airplane mode (the system says "offline"), and the test server out of reach. */
export function offline(device: AndroidDevice, link: Link) {
  adb(device, "shell", "cmd", "connectivity", "airplane-mode", "enable");
  link.cut();
}

export function online(device: AndroidDevice, link: Link) {
  link.restore();
  adb(device, "shell", "cmd", "connectivity", "airplane-mode", "disable");
}
