// The last step of the first-run dialog while the first scan runs: the progress bar must have a
// name and the page must pass axe. What the dialog asks the server is a fixed answer, so nothing
// here changes the real setup, starts a scan or depends on whether the server is scanning.
import { expect, test } from "@playwright/test";
import { axeFindings } from "./axe";
import { scanState, type ScanState } from "./scan";

test.use({ reducedMotion: "reduce", timezoneId: "UTC" });

const STATES: { state: ScanState; name: RegExp }[] = [
  { state: "queued", name: /Scan wartet/ },
  { state: "running", name: /Scan läuft/ },
];

const SETUP = {
  pending: false,
  admin_from_env: false,
  roots_from_env: false,
  music_dir: "/music",
  mounts: [],
  candidates: [],
  roots: [{ path: "/music/main", track_count: 120 }],
  data_persistent: true,
  analysis_available: false,
  cpus: 4,
  https: true,
  proxy_not_trusted: false,
  utc_offset_minutes: 0,
};

const PROBE = {
  path: "/music/main",
  readable: true,
  complete: true,
  audio_files: 120,
  size_bytes: 1_200_000_000,
  formats: [{ ext: "mp3", count: 120 }],
  image_files: 10,
  other_files: 0,
  folders: 10,
  folders_with_music: 10,
  folders_with_cover: 10,
  unreadable_folders: 0,
  unreadable_examples: [],
  samples: [],
  warnings: [],
  owner: null,
  mode: null,
  container_user: null,
};

for (const { state, name } of STATES) {
  test(`setup, last step, with a scan that is ${state}: named progress bar, axe finds nothing`, async ({ page }) => {
    await scanState(page, state);
    const api = (path: string) => (url: URL) => url.pathname.endsWith(`/api/v1${path}`);
    await page.route(api("/admin/setup"), (route) => route.fulfill({ json: SETUP }));
    await page.route(api("/admin/setup/probe"), (route) => route.fulfill({ json: PROBE }));
    await page.route(api("/admin/setup/complete"), (route) => route.fulfill({ json: {} }));
    await page.route(api("/admin/stats"), (route) => route.fulfill({ json: { tracks: 40, albums: 5, artists: 3 } }));

    await page.goto("setup");
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByRole("button", { name: "Einrichtung abschließen" }).click();

    const bar = page.getByRole("progressbar", { name });
    await expect(bar).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Dateien geprüft")).toBeVisible();
    expect(await axeFindings(page)).toEqual([]);
  });
}
