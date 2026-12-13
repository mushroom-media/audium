import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import ts from "typescript-eslint";
import svelteConfig from "./svelte.config.js";

// Finds mistakes; how the code looks is Prettier's business (`npm run format:check`).
export default defineConfig(
  globalIgnores(["dist/", "dist-app/", "coverage/", "e2e/.results/"]),
  js.configs.recommended,
  ts.configs.recommended,
  svelte.configs.recommended,
  svelte.configs.prettier,
  {
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      // A leading underscore says "has to be there, is not used": a parameter or an entry that
      // comes before the needed one, or a property taken out of a rest.
      "@typescript-eslint/no-unused-vars": ["error", { args: "all", argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Playwright fixtures name what they need in an object pattern, also when that is nothing.
      "no-empty-pattern": ["error", { allowObjectPatternsAsParameters: true }],
      // Maps and sets here are either plain bookkeeping that nothing may react to, or replaced as a
      // whole when they change (`mine.favoriteTracks = next`). SvelteMap, SvelteSet and
      // SvelteURLSearchParams would make them reactive entry by entry, which changes behaviour.
      "svelte/prefer-svelte-reactivity": "off",
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: {
      parserOptions: { parser: ts.parser, extraFileExtensions: [".svelte"], svelteConfig },
    },
    // TypeScript knows which names exist, DOM types included (`npm run check`); this rule does not.
    // typescript-eslint turns it off for .ts files for the same reason.
    rules: { "no-undef": "off" },
  },
  {
    // Run by Node; the browser checks also hand functions to the page.
    files: ["e2e/**", "*.config.{js,ts}"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["public/sw.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.serviceworker } },
    // Crashes on a script that is not a module (eslint-plugin-svelte 3.24); not a component anyway.
    rules: { "svelte/no-inner-declarations": "off" },
  },
);
