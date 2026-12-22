// "Now playing" tags a lossless file that plays as it is ("Lossless", without the file format), and only then: a
// converted stream (a lower streaming quality) is lossy, and so is an MP3. The synthetic library
// has no audio files, so the stream is answered with a second of silence whatever was asked for.
import { expect, test, type Page } from "@playwright/test";
import { axeFindings, ready } from "./axe";

const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

/** A WAV of one second of silence (8 kHz, 8 bit mono). */
function silence(): Buffer {
  const n = 8000;
  const b = Buffer.alloc(44 + n, 0x80);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  return b;
}

const API = { headers: { "X-Requested-With": "audium" } };

/** The first album whose tracks are all of this codec. */
async function albumOf(page: Page, codec: string): Promise<number> {
  const { items } = await (await page.request.get("/api/v1/albums?limit=200", API)).json();
  for (const album of items as { id: number }[]) {
    const { tracks } = await (await page.request.get(`/api/v1/albums/${album.id}`, API)).json();
    if (tracks.length >= 2 && tracks.every((t: { codec: string }) => t.codec === codec)) return album.id;
  }
  throw new Error(`no ${codec} album in the test library`);
}

async function playAndOpen(page: Page, album: number) {
  await page.route("**/stream**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: silence() }));
  await ready(page, `albums/${album}`, "main .row .title");
  await page.locator("main").getByRole("button", { name: "Abspielen", exact: true }).click();
  await expect(page.locator("footer.bar").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog", { name: "Jetzt läuft" })).toBeVisible();
}

const tag = (page: Page) => page.getByRole("dialog", { name: "Jetzt läuft" }).locator(".lossless");

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    test.use({ viewport: screen.viewport });

    test("a FLAC file played as it is carries the tag, accessible and without axe findings", async ({ page }) => {
      await playAndOpen(page, await albumOf(page, "flac"));
      await expect(tag(page)).toHaveText("Lossless");
      expect(await axeFindings(page, ".np")).toEqual([]);
    });

    test("an MP3 does not", async ({ page }) => {
      await playAndOpen(page, await albumOf(page, "mp3"));
      await expect(page.getByRole("dialog", { name: "Jetzt läuft" }).locator(".meta h2")).toBeVisible();
      await expect(tag(page)).toHaveCount(0);
    });

    test("a converted stream of a FLAC file does not", async ({ page }) => {
      const album = await albumOf(page, "flac");
      const quality = (stream_quality: string) => page.request.patch("/api/v1/auth/me/settings", { ...API, data: { stream_quality } });
      expect((await quality("low")).ok()).toBeTruthy();
      try {
        await playAndOpen(page, album);
        await expect(page.getByRole("dialog", { name: "Jetzt läuft" }).locator(".meta h2")).toBeVisible();
        await expect(tag(page)).toHaveCount(0);
      } finally {
        await quality("auto");
      }
    });
  });
}
