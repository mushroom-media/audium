import { defineConfig } from "@playwright/test";

// Browser checks against a running audium with the synthetic library
// (`audium gen-testlib --mode db --heavy`, see docs/quality.md):
//   perf.e2e.ts  load times, requests and DOM size of the heavy pages
//   a11y.e2e.ts  axe accessibility scan of every page, and of the website
// Both compare with e2e/baseline.json (the gate, scripts in e2e/gate.ts).
//   ui.e2e.ts, ui-dialogs.e2e.ts  console, structure, keyboard, layout and motion of every page
//                                 (e2e/pages.ts) and dialog; any finding fails, no baseline
const base = process.env.AUDIUM_E2E_URL ?? "http://localhost:8099";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  outputDir: "e2e/.results",
  fullyParallel: false,
  workers: 1, // timings measured one at a time
  retries: 0,
  timeout: 120_000,
  reporter: [["list"]],
  globalSetup: "./e2e/login.ts",
  use: {
    baseURL: base,
    storageState: "e2e/.results/state.json",
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
  },
});
