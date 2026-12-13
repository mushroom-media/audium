// In the Android app a long press marks no text (android.css, loaded by main.ts), except in text
// fields and in what people have to copy. That the WebView really behaves so is tested in the app
// itself (e2e/android/select.android.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import css from "./android.css?raw";
import newPlaylist from "./lib/components/NewPlaylist.svelte?raw";
import auth from "./routes/Auth.svelte?raw";
import analysis from "./routes/settings/Analysis.svelte?raw";
import apps from "./routes/settings/Apps.svelte?raw";
import jobs from "./routes/settings/Jobs.svelte?raw";
import users from "./routes/settings/Users.svelte?raw";

const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 6; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36 Edg/141.0";

/** Starts the web UI (main.ts) as the app build or the web build in a browser with `userAgent`;
 * whether it loaded the Android app's stylesheet. */
async function start(build: "app" | "web", userAgent: string): Promise<boolean> {
  vi.resetModules();
  vi.stubEnv("VITE_AUDIUM_APP", build === "app" ? "1" : "");
  vi.stubGlobal("navigator", { userAgent, language: "de" });
  vi.stubGlobal("document", { getElementById: () => null, addEventListener: () => {}, documentElement: {} });
  vi.stubGlobal("window", { addEventListener: () => {} });
  let loaded = false;
  vi.doMock("svelte", async (original) => ({ ...(await original<typeof import("svelte")>()), mount: () => ({}) }));
  vi.doMock("./App.svelte", () => ({ default: {} }));
  vi.doMock("./android.css", () => {
    loaded = true;
    return {};
  });
  await import("./main");
  await vi.dynamicImportSettled();
  return loaded;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("svelte");
  vi.doUnmock("./App.svelte");
  vi.doUnmock("./android.css");
});

describe("marking text", () => {
  it("is switched off in the Android app", async () => {
    expect(await start("app", ANDROID)).toBe(true);
  });

  it("stays possible in the desktop app", async () => {
    expect(await start("app", WINDOWS)).toBe(false);
  });

  it("stays possible in the browser and the installed web app, on Android too", async () => {
    expect(await start("web", ANDROID)).toBe(false);
  });

  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(",").map((s) => s.trim()),
    value: /(?<!-)user-select:\s*(\w+)/.exec(body)?.[1],
  }));
  const markable = rules[1].selectors;

  it("is off for the whole page, but not for text fields and .selectable", () => {
    expect(rules.map((r) => r.value)).toEqual(["none", "text"]);
    expect(rules[0].selectors).toEqual(["html"]);
    expect(markable).toEqual(expect.arrayContaining(["input", "textarea", '[contenteditable]:not([contenteditable="false"])', ".selectable"]));
  });

  it.each([
    ["app password", "code", apps, '<code class="pw">{created.password}</code>'],
    ["server address", "code", apps, "<code>{server}</code>"],
    ["invite link", "code", users, "<code>{lastInvite}</code>"],
    ["a failed job's error", ".set-warn", jobs, '<span class="set-warn set-mono">{j.error}</span>'],
    ["a failed analysis' error", ".set-mono", analysis, '<small class="set-mono">{job.error}</small>'],
    ["why a track could not be analysed", ".failures li", analysis, "<li><code>{f.path}</code> – {f.error}</li>"],
    ["why the analysis did not start", ".bad + small", analysis, '<strong class="bad">{t("Start fehlgeschlagen")}</strong><small>{startError}</small>'],
    ["a wrong login", ".error", auth, '<p class="error" role="alert">{error}</p>'],
    ["a playlist that could not be saved", ".err", newPlaylist, '<p class="err">{error}</p>'],
  ])("leaves %s markable", (_what, selector, source, markup) => {
    expect(markable).toContain(selector);
    expect(source).toContain(markup); // the page still writes it so that the selector finds it
  });
});
