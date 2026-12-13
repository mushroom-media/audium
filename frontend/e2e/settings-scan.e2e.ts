// Settings > Library folders while a scan runs: the progress bar must have a name and the page must
// pass axe, in every state a scan job can show. The other checks pin the page to "no scan running"
// (scan.ts), so what a running scan shows is checked here, on purpose, not when the server happens
// to be scanning. The scan job is a fixed answer; nothing here starts a real scan.
import { expect, test } from "@playwright/test";
import { axeFindings, ready } from "./axe";
import { scanState, type ScanState } from "./scan";

test.use({ reducedMotion: "reduce" });

const STATES: { state: ScanState; name: RegExp; now: string | null }[] = [
  { state: "queued", name: /Scan wartet/, now: null },
  { state: "running", name: /Scan läuft/, now: "33" },
  { state: "running-unknown-total", name: /Scan läuft/, now: null },
];

for (const { state, name, now } of STATES) {
  test(`a scan that is ${state} shows a named progress bar and passes axe`, async ({ page }) => {
    await scanState(page, state);
    await ready(page, "settings/library", ".tiles");
    const bar = page.getByRole("progressbar", { name });
    await expect(bar).toBeVisible();
    if (now === null) await expect(bar).not.toHaveAttribute("aria-valuenow");
    else await expect(bar).toHaveAttribute("aria-valuenow", now);
    await expect(page.getByRole("button", { name: "Abbrechen" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Jetzt scannen" })).toHaveCount(0);
    expect(await axeFindings(page)).toEqual([]);
  });
}

test("with no scan running there is no progress bar and the scan button is ready", async ({ page }) => {
  await scanState(page, "idle");
  await ready(page, "settings/library", ".tiles");
  await expect(page.getByRole("button", { name: "Jetzt scannen", disabled: false })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});
