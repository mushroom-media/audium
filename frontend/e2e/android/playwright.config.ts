import { defineConfig } from "@playwright/test";

// The tests in the real Android app (*.android.ts): Playwright drives the WebView of the debug
// build in an emulator over ADB. Started by `npm run e2e:android` (run.mjs), which brings up the
// test server, the emulator and the app first; see docs/development.md.
export default defineConfig({
  testDir: ".",
  testMatch: "*.android.ts",
  outputDir: "../.results/android",
  fullyParallel: false,
  workers: 1, // one emulator
  retries: 0,
  timeout: 240_000, // with the app's start, which is slow the first time after a boot
  expect: { timeout: 15_000 },
  reporter: [["list"]],
});
