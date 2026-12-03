// A station on a track: its first row (the seed) has no "Mag ich nicht" button, the others do.
// The columns must still line up from row to row.
import { expect, test } from "@playwright/test";
import { ready } from "./axe";

test.use({ viewport: { width: 1440, height: 900 } });

test("the seed row of a track radio lines up with the rows below it", async ({ page }) => {
  await ready(page, "radio/track/1", "[role=listitem] .row .dur");
  const rows = page.locator("[role=listitem] .row");
  await expect(rows.nth(2)).toBeVisible();
  await expect(rows.first().locator("button.dislike")).toHaveCount(0);
  await expect(rows.nth(1).locator("button.dislike")).toHaveCount(1);

  const left = async (row: number, sel: string) => Math.round((await rows.nth(row).locator(sel).boundingBox())!.x);
  for (const sel of [".dur", ".album", ".actions"]) {
    expect(await left(0, sel), sel).toBe(await left(1, sel));
  }
});
