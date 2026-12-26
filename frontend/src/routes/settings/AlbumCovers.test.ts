// The switches and buttons of the album cover scan under Schnittstellen: what is sent, what shows once it is on,
// both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: AlbumCovers } = await import("./AlbumCovers.svelte");
const { setLanguage } = await import("../../lib/i18n.svelte");

const html = (props: { on?: boolean; auto?: boolean }) => render(AlbumCovers, { props: { on: false, auto: false, onchange: async () => {}, ...props } }).body;

afterEach(() => setLanguage("de"));

describe("album cover scan switch", () => {
  it("says what is sent, and shows nothing but the switch while it is off", () => {
    const body = html({});
    expect(body).toContain("Gesendet werden nur Albumtitel, Albumkünstler, Titelzahl und MusicBrainz-IDs");
    expect(body).not.toContain("checked");
    expect(body).not.toContain("Für neue Alben automatisch");
    expect(body).not.toContain("Alle neu prüfen");
  });

  it("offers the automatic run and the buttons once it is on", () => {
    const body = html({ on: true });
    expect(body).toContain("Für neue Alben automatisch");
    expect(body).toContain("Albumcover jetzt suchen");
    expect(body).toContain("Alle neu prüfen");
    expect(body).toContain("Abbrechen");
    expect(html({ on: true, auto: true }).match(/checked/g)).toHaveLength(2);
  });

  it("says it in English too", () => {
    setLanguage("en");
    const body = html({ on: true });
    expect(body).toContain("Fetch missing album covers from the web");
    expect(body).toContain("Automatic for new albums");
    expect(body).toContain("Check all again");
  });
});

describe("album cover scan progress and list", () => {
  const state = (over: object = {}) => ({
    on: true,
    auto: false,
    running: false,
    missing: 42,
    pending: 0,
    total: 1310,
    checked: 240,
    found: 198,
    none: 31,
    error: 11,
    ...over,
  });
  const show = (props: object) => render(AlbumCovers, { props: { on: true, auto: false, onchange: async () => {}, ...props } }).body;
  const albums = [
    { id: 1, title: "Album A", artist: "Band", status: "none", reason: "ambiguous", locked: false },
    { id: 2, title: "Album B", artist: "Band", status: "error", reason: null, locked: false },
  ];

  it("shows a run as a named progress bar with a status line", () => {
    const body = show({ state: state({ running: true }) });
    expect(body).toContain('role="progressbar"');
    expect(body).toContain('aria-valuenow="18"');
    expect(body).toContain('role="status"');
    expect(body).toContain("Suche läuft: 240 von 1.310 Alben geprüft");
    expect(body).toContain("42 Alben haben kein Cover.");
  });

  it("has a bar without a value while the size of the run is not known", () => {
    const body = show({ state: state({ running: true, total: 0, checked: 0 }) });
    expect(body).not.toContain("aria-valuenow");
    expect(body).toContain("indeterminate");
  });

  it("lists the albums without a cover with the state in words, and offers more", () => {
    const body = show({ state: state(), missing: { items: albums, total: 3 } });
    expect(body).toContain("Ohne Cover (3)");
    expect(body).toContain('href="/albums/1"');
    expect(body).toContain("Kein sicherer Treffer: mehrdeutig");
    expect(body).toContain("Fehler, wird wiederholt");
    expect(body).toContain("Mehr laden");
    expect(show({ state: state(), missing: { items: albums, total: 2 } })).not.toContain("Mehr laden");
    expect(show({ state: state() })).not.toContain("Ohne Cover");
  });
});
