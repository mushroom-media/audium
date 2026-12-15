// The progress bar of a scan with no known end has a name in both languages, for a scan that
// waits and for one that runs (axe: aria-progressbar-name).
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ScanProgress } = await import("./ScanProgress.svelte");
const { setLanguage } = await import("../i18n.svelte");

const html = (status: string) => render(ScanProgress, { props: { status, progress: 40 } }).body;

afterEach(() => setLanguage("de"));

describe("ScanProgress", () => {
  it("is a progress bar named after what the scan does", () => {
    setLanguage("de");
    expect(html("queued")).toContain('role="progressbar"');
    expect(html("queued")).toContain('aria-label="Scan wartet …"');
    expect(html("running")).toContain('aria-label="Scan läuft"');
  });

  it("says how many files are checked", () => {
    setLanguage("de");
    expect(html("running")).toContain("40 Dateien geprüft");
  });

  it("is named in English too", () => {
    setLanguage("en");
    expect(html("queued")).toContain('aria-label="Scan waiting …"');
    expect(html("running")).toContain('aria-label="Scan running"');
  });
});
