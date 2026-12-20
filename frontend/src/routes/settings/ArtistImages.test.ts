// The switches and buttons of the picture lookup under Schnittstellen: what is sent, what needs what,
// and both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ArtistImages } = await import("./ArtistImages.svelte");
const { setLanguage } = await import("../../lib/i18n.svelte");

const html = (props: { on?: boolean; auto?: boolean; musicbrainz?: boolean }) =>
  render(ArtistImages, { props: { on: false, auto: false, musicbrainz: true, onchange: async () => {}, ...props } }).body;

afterEach(() => setLanguage("de"));

describe("Wikimedia pictures switch", () => {
  it("says what is sent, and shows nothing but the switch while it is off", () => {
    const body = html({});
    expect(body).toContain("Gesendet werden nur MusicBrainz-IDs und Dateinamen");
    expect(body).not.toContain("checked");
    expect(body).not.toContain("Für neue Künstler automatisch");
    expect(body).not.toContain("Alle neu prüfen");
  });

  it("offers the automatic run and both buttons once it is on", () => {
    const body = html({ on: true });
    expect(body).toContain("Für neue Künstler automatisch");
    expect(body).toContain("Bilder jetzt suchen");
    expect(body).toContain("Alle neu prüfen");
    expect(body).not.toContain("disabled");
    expect(html({ on: true, auto: true }).match(/checked/g)).toHaveLength(2);
  });

  it("needs the MusicBrainz connection: says so and keeps the buttons off", () => {
    const body = html({ on: true, musicbrainz: false });
    expect(body).toContain("Dafür muss auch die Verbindung zu MusicBrainz an sein");
    expect(body.match(/disabled/g)).toHaveLength(2);
    expect(html({ on: true })).not.toContain("Dafür muss auch");
  });

  it("says it in English too", () => {
    setLanguage("en");
    const body = html({ on: true });
    expect(body).toContain("Wikimedia Commons: pictures of the artists");
    expect(body).toContain("Automatic for new artists");
    expect(body).toContain("Check all again");
  });
});
