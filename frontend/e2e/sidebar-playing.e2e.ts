// The sidebar marks the playlist that plays: a speaker with a name for screen readers. Paused, the mark
// goes; another source takes it away; and it is never shown when the stream fails.
// The synthetic library has no audio files, so the stream is answered with a second of silence
// (the failing case uses the real answer: an error).
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

const LINK = "nav a.pl[href*='playlists/']";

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

async function withSound(page: Page) {
  await page.route("**/stream**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: silence() }));
}

test("the playing playlist is marked for everybody, paused it is not, and the mark moves with the source", async ({ page }) => {
  await withSound(page);
  await ready(page, "", LINK);
  const first = page.locator(LINK).first();
  const second = page.locator(LINK).nth(1);
  const mark = (link: typeof first) => link.getByRole("img", { name: "Spielt" });
  await expect(mark(first)).toHaveCount(0);

  await first.dblclick();
  await expect(mark(first)).toBeVisible();
  await expect(mark(second)).toHaveCount(0);

  await page.locator("footer.bar").getByRole("button", { name: "Pause", exact: true }).click();
  await expect(mark(first)).toHaveCount(0);

  await second.dblclick();
  await expect(mark(second)).toBeVisible();
  await expect(mark(first)).toHaveCount(0);
});

test("a playlist whose stream fails is not marked as playing", async ({ page }) => {
  await ready(page, "", LINK);
  const link = page.locator(LINK).first();
  await link.dblclick();
  await expect(page.locator("footer.bar").getByRole("status")).toBeVisible(); // the error message
  await expect(link.getByRole("img", { name: "Spielt" })).toHaveCount(0);
});
