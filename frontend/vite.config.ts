import { readFileSync } from "node:fs";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type Plugin } from "vite";

const RAW = "\0raw-text:";

/** In tests, `file?raw` is a module of its own under a name that is not the file's. Else V8 reports
 * the text module as the file itself: every file a test only reads (i18n.test.ts reads them all)
 * would count as loaded, with no lines, and coverage would never see that nothing tests it. */
function rawTextInTests(): Plugin {
  return {
    name: "audium:raw-text-in-tests",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!source.endsWith("?raw")) return;
      const found = await this.resolve(source.slice(0, -"?raw".length), importer, { skipSelf: true });
      return found && `${RAW}${encodeURIComponent(found.id)}.txt`;
    },
    load(id) {
      if (!id.startsWith(RAW)) return;
      const file = decodeURIComponent(id.slice(RAW.length, -".txt".length));
      this.addWatchFile(file);
      return `export default ${JSON.stringify(readFileSync(file, "utf8"))}`;
    },
  };
}

// Web UI: relative asset URLs + a <base href> injected by the backend, so one build works under any
// base path. The apps (`--mode app`, see app/README.md) are served from the root of their own
// origin and nobody injects a <base>: absolute asset URLs, else a reload on /album/5 would look
// for /album/assets/….
export default defineConfig(({ mode }) => ({
  base: mode === "app" ? "/" : "./",
  plugins: [svelte(), mode === "test" && rawTextInTests()],
  build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 200 },
  server: {
    port: 5173,
    proxy: { "/api": process.env.AUDIUM_DEV_BACKEND ?? "http://127.0.0.1:8080" },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "e2e/**/*.test.ts"],
    // Measured with --coverage (scripts/check.mjs, which holds the changed lines to 80 %). `include`
    // also lists the files no test imports; what counts is in scripts/coverage.mjs.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,js,svelte}", "public/sw.js"],
      exclude: ["src/**/*.test.{ts,js}", "src/**/*.d.ts"],
      reporter: ["lcovonly"],
      reportsDirectory: "coverage",
    },
  },
}));
