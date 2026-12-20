// The inside of the artist picture dialog: where the picture comes from, its credit, why there is none
// and what an admin can do.
import { render } from "svelte/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArtistImageState } from "../api";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ArtistImageBody } = await import("./ArtistImageBody.svelte");
const { setLanguage } = await import("../i18n.svelte");

const base: ArtistImageState = { cover: null, source: null, locked: false, status: "none", reason: "no_image", credit: null, search_on: true };
const html = (image: Partial<ArtistImageState>, busy = false) =>
  render(ArtistImageBody, { props: { image: { ...base, ...image }, busy, onupload: () => {}, onremove: () => {}, onsearch: () => {} } }).body;

afterEach(() => setLanguage("de"));

describe("artist picture dialog body", () => {
  it("says there is none and why, and offers the upload and the removal", () => {
    const body = html({});
    expect(body).toContain("Kein eigenes Bild");
    expect(body).toContain("Wikidata hat kein Bild");
    expect(body).toContain("Bild hochladen");
    expect(body).toContain(">Entfernen</button>");
    expect(body).not.toContain("Wieder automatisch suchen");
    expect(body).toContain('accept="image/jpeg,image/png,image/webp"');
  });

  it("shows the credit of a picture from Wikimedia, and no hint", () => {
    const body = html({
      source: "wikimedia",
      cover: "abc",
      credit: { author: "Jane Doe", license: "CC BY-SA 4.0", license_url: null, page_url: null },
    });
    expect(body).toContain("Ein Bild von Wikimedia Commons.");
    expect(body).toContain("Jane Doe");
    expect(body).not.toContain("Wikidata hat kein Bild");
  });

  it("offers to search again after a removal, instead of removing", () => {
    const body = html({ locked: true });
    expect(body).toContain("Wieder automatisch suchen");
    expect(body).not.toContain(">Entfernen</button>");
    expect(body).toContain("kein Bild mehr gesucht");
  });

  it("keeps the buttons off while something is going on", () => {
    expect(html({}, true).match(/disabled/g)).toHaveLength(2);
    expect(html({}).match(/disabled/g)).toBeNull();
  });

  it("says it in English too", () => {
    setLanguage("en");
    expect(html({ locked: true })).toContain("Search automatically again");
  });
});
