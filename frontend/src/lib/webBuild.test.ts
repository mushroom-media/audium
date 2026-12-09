// What only the apps need stays out of the web build (the gate measures every byte of it): the
// bundler drops code behind `import.meta.env.VITE_AUDIUM_APP === "1"`, but not behind a value that
// is only false at run time. The guards are checked here, in the source.
import { describe, expect, it } from "vitest";
import app from "../App.svelte?raw";
import native from "./native.ts?raw";

const GUARD = 'import.meta.env.VITE_AUDIUM_APP === "1"';

describe("the web build", () => {
  it("leaves out the desktop app's window buttons (WindowFrame)", () => {
    const uses = [...app.matchAll(/\{#if ([^}]*)\}<WindowFrame/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const condition of uses) expect(condition.startsWith(GUARD), condition).toBe(true);
  });

  it("leaves out the Tauri API the Android player talks to", () => {
    expect(native).toMatch(/export const nativePlayback =\s*import\.meta\.env\.VITE_AUDIUM_APP === "1" &&/);
    expect(native).toContain(`if (${GUARD}) quiet(call("connect"`);
  });
});
