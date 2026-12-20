// Small screen-reader fixes in Settings: one h1 per page on wide screens, and a "Remove" button
// per offline device that names the device.
import { expect, test } from "@playwright/test";
import { ready } from "./axe";

test("settings on a wide screen have exactly one h1, the section's", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page, "settings/playback", "main h1");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("main h1")).toHaveText(/\S/);
  // The index is still headed, one level below.
  await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
});

test("settings index on a phone is the page: one h1", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await ready(page, "settings", "main h1");
  await expect(page.locator("h1:visible")).toHaveCount(1);
});

test("the remove buttons of offline devices name the device", async ({ page }) => {
  await page.route("**/api/v1/devices/known", (route) =>
    route.fulfill({
      json: [
        { id: "old-phone", name: "Altes Handy", kind: "phone", online: false, last_seen: Date.now() - 3_600_000 },
        { id: "old-laptop", name: "Küchen-Laptop", kind: "desktop", online: false, last_seen: Date.now() - 7_200_000 },
      ],
    }),
  );
  await ready(page, "settings/devices", "text=Altes Handy");
  const buttons = page.getByRole("button", { name: /entfernen|remove/i });
  await expect(buttons).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Altes Handy/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Küchen-Laptop/ })).toBeVisible();
});
