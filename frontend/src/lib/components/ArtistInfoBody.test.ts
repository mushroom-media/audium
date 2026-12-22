// The info of an artist: the country with where it comes from, or why there is none; the field for an
// admin to set it; the genres. In both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { ArtistInfo as ArtistInfoData } from "../api";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ArtistInfoBody } = await import("./ArtistInfoBody.svelte");
const { default: ArtistInfo } = await import("./ArtistInfo.svelte");
const { setLanguage } = await import("../i18n.svelte");
const { ui } = await import("../ui.svelte");

const base: ArtistInfoData = { country: null, country_source: null, genres: [], lookup: "ok", has_mbid: true };
const html = (info: Partial<ArtistInfoData>, admin = false) =>
  render(ArtistInfoBody, { props: { info: { ...base, ...info }, admin, busy: false, onsave: () => {} } }).body;

afterEach(() => setLanguage("de"));

describe("artist info", () => {
  it("names the country in the language and where it comes from", () => {
    const body = html({ country: "DE", country_source: "musicbrainz" });
    expect(body).toContain("Deutschland");
    expect(body).toContain("(laut MusicBrainz)");
    expect(html({ country: "DE", country_source: "manual" })).toContain("(von Hand gesetzt)");
    setLanguage("en");
    expect(html({ country: "DE", country_source: "manual" })).toContain("Germany");
  });

  it("says why there is no country", () => {
    const body = html({ lookup: "off" });
    expect(body).toContain("ausgeschaltet");
    expect(body).toContain("Ein Admin kann das Land von Hand setzen.");
    expect(body).not.toContain("<select");
  });

  it("gives an admin the field, and the way back only for a country set by hand", () => {
    const body = html({}, true);
    expect(body).toContain('<label for="artist-country">Land von Hand setzen</label>');
    expect(body).toContain('<option value="SE">Schweden</option>');
    expect(body).not.toContain("entfernen");
    expect(html({ country: "SE", country_source: "musicbrainz" }, true)).not.toContain("entfernen");
    expect(html({ country: "SE", country_source: "manual" }, true)).toContain("Von Hand gesetztes Land entfernen");
  });

  it("lists the genres, or says there are none", () => {
    expect(html({ genres: [{ name: "Indie Rock", votes: 3, auto_id: null }] })).toContain("Indie Rock");
    expect(html({})).toContain("Keine.");
  });

  it("opens as a dialog that is loading", () => {
    ui.artistChanged = 0;
    const body = render(ArtistInfo, { props: { artist: { id: 1, name: "Band" }, onclose: () => {} } }).body;
    expect(body).toContain("Info: Band");
    expect(body).toContain("Lädt …");
  });
});
