// The sound wave in "Now playing": chosen per device in Settings > Playback, a tap on it switches
// between it and the cover, and both are kept over a reload. Without a backdrop behind it.
// The synthetic library has no audio files, so the stream is never answered: the player stays
// at its start and no play is reported (that would show up in the history of other tests).
import { expect, test, type Page } from "@playwright/test";
import { axeFindings, ready } from "./axe";

const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

const API = { headers: { "X-Requested-With": "audium" } };

// axe reads the colours as they are drawn: stop the view's transitions and wait until the running
// ones are over (CI is slower than a laptop). Only this view's, and only those that end: the view
// itself has endless ones (the buffering ring while the stream is never answered, the drifting
// backdrop while it "plays"), which change no colour.
async function settled(page: Page) {
  await page.addStyleTag({ content: ".np, .np *, .np *::before, .np *::after { transition: none !important; }" });
  await expect
    .poll(() =>
      page
        .locator(".np")
        .evaluate(
          (el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity).length,
        ),
    )
    .toBe(0);
}

async function openNowPlaying(page: Page) {
  const { items } = await (await page.request.get("/api/v1/albums?limit=20", API)).json();
  await page.route("**/stream**", () => {});
  await ready(page, `albums/${items[0].id}`, "main .row .title");
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await expect(page.locator("footer.bar").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog", { name: "Jetzt läuft" })).toBeVisible();
}

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test.use({ viewport: screen.viewport });

    test("the cover is the default; the sound wave is chosen in the settings and switched by a tap", async ({ page }) => {
      await ready(page, "settings/playback", "main h1");
      const choice = page.getByRole("radiogroup", { name: "Anzeige" });
      await expect(choice.getByRole("radio", { name: "Album-Cover" })).toHaveAttribute("aria-checked", "true");
      await choice.getByRole("radio", { name: "Soundwave" }).click();
      await expect(choice.getByRole("radio", { name: "Soundwave" })).toHaveAttribute("aria-checked", "true");

      await openNowPlaying(page);
      const np = page.getByRole("dialog", { name: "Jetzt läuft" });
      await expect(np.locator(".art canvas")).toBeVisible();
      await expect(np.locator(".art img")).toHaveCount(0);
      await expect(np.locator(".backdrops")).toHaveCSS("opacity", "0");
      await settled(page);
      expect(await axeFindings(page, ".np")).toEqual([]);

      // A tap (or the keyboard) shows the cover, and again the sound wave.
      await np.getByRole("button", { name: "Cover zeigen" }).click();
      await expect(np.locator(".art canvas")).toHaveCount(0);
      await expect(np.locator(".art img")).toBeVisible();
      await expect(np.locator(".backdrops")).not.toHaveCSS("opacity", "0");
      await settled(page);
      expect(await axeFindings(page, ".np")).toEqual([]);

      // Kept for this device: after a reload the cover is still what is shown, the wave still chosen.
      await page.reload();
      await openNowPlaying(page);
      await expect(np.locator(".art img")).toBeVisible();
      await np.getByRole("button", { name: "Soundwave zeigen" }).focus();
      await page.keyboard.press("Enter");
      await expect(np.locator(".art canvas")).toBeVisible();
    });

    test("with the cover chosen, the cover is no button", async ({ page }) => {
      await openNowPlaying(page);
      const np = page.getByRole("dialog", { name: "Jetzt läuft" });
      await expect(np.locator(".art img")).toBeVisible();
      await expect(np.locator(".art button")).toHaveCount(0);
    });
  });
}
