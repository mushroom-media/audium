// The genres of an artist: a link where audium has a genre page, plain text elsewhere, nothing without
// genres, and the label in both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ArtistGenres } = await import("./ArtistGenres.svelte");
const { setLanguage } = await import("../i18n.svelte");

const html = (genres: { name: string; votes: number; auto_id: number | null }[]) => render(ArtistGenres, { props: { genres } }).body;

afterEach(() => setLanguage("de"));

describe("ArtistGenres", () => {
  it("links the genres audium has a page for and shows the others as text", () => {
    const body = html([
      { name: "Indie Rock", votes: 12, auto_id: 7 },
      { name: "Post-Punk", votes: 5, auto_id: null },
    ]);
    expect(body).toMatch(/<a class="[^"]*chip[^"]*" href="[^"]*\/discover\/7">Indie Rock<\/a>/);
    expect(body).toMatch(/<span class="[^"]*chip[^"]*">Post-Punk<\/span>/);
    expect(body).not.toContain("discover/null");
    expect(body).toContain('aria-label="Genres laut MusicBrainz"');
  });

  it("shows nothing for an artist without genres", () => {
    expect(html([])).not.toContain("<ul");
  });

  it("labels the list in English", () => {
    setLanguage("en");
    expect(html([{ name: "Jazz", votes: 1, auto_id: null }])).toContain('aria-label="Genres according to MusicBrainz"');
  });
});
