// The MusicBrainz switch under Schnittstellen: what it says about the data that goes out, how far it
// is, and both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: MusicBrainzArtists } = await import("./MusicBrainzArtists.svelte");
const { setLanguage } = await import("../../lib/i18n.svelte");

const html = (props: {
  on?: boolean;
  known?: number;
  withGenres?: number;
  withCountry?: number;
  pending?: number;
  lbOn?: boolean;
  lbKnown?: number;
  lbPending?: number;
}) =>
  render(MusicBrainzArtists, {
    props: {
      on: false,
      known: 0,
      withGenres: 0,
      withCountry: 0,
      pending: 0,
      onchange: () => {},
      lbOn: false,
      lbKnown: 0,
      lbPending: 0,
      onlbchange: () => {},
      ...props,
    },
  }).body;

afterEach(() => setLanguage("de"));

describe("MusicBrainz switch", () => {
  it("says what is sent and that it fetches the country, and is off or on as given", () => {
    expect(html({})).toContain("Herkunftsland");
    expect(html({})).toContain("Gesendet wird die MusicBrainz-ID des Künstlers");
    expect(html({})).not.toContain("checked");
    expect(html({ on: true })).toContain("checked");
  });

  it("shows the progress only when there is some", () => {
    expect(html({})).not.toContain("Bisher");
    expect(html({})).not.toContain("offen");
    expect(html({})).not.toContain("Herkunftsland.");
    const body = html({ known: 40, withGenres: 31, withCountry: 25, pending: 12 });
    expect(body).toContain("25 Künstler haben ein Herkunftsland.");
    expect(body).toContain("Bisher für 40 Künstler abgefragt, 31 davon mit Genres.");
    expect(body).toContain("Noch 12 Künstler offen.");
  });

  it("has its own switch for the country from ListenBrainz, apart from MusicBrainz", () => {
    const off = html({ on: true });
    expect(off).toContain("ListenBrainz: Herkunftsland der Künstler");
    expect(off).toContain("nie ein Name");
    expect(off.match(/checked/g)).toHaveLength(1); // MusicBrainz only
    expect(html({ lbOn: true }).match(/checked/g)).toHaveLength(1); // ListenBrainz only
    expect(off).not.toContain("von ListenBrainz.");
    const body = html({ lbOn: true, lbKnown: 7, lbPending: 3 });
    expect(body).toContain("7 Künstler haben ihr Land von ListenBrainz.");
    expect(body).toContain("Noch 3 Künstler offen.");
  });

  it("says it in English too", () => {
    setLanguage("en");
    const body = html({ known: 2, withGenres: 1, withCountry: 2, pending: 3 });
    expect(body).toContain("country of origin");
    expect(body).toContain("2 artists have a country of origin.");
    expect(body).toContain("MusicBrainz: genres of the artists");
    expect(body).toContain("Asked for 2 artists so far, 1 of them with genres.");
    expect(body).toContain("3 artists still to go.");
    expect(html({ lbKnown: 4 })).toContain("4 artists have their country from ListenBrainz.");
  });
});
