// The credit of a picture from Wikimedia Commons: author, licence and the file's page, as links.
import { render } from "svelte/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImageCredit } from "../api";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ArtistCredit } = await import("./ArtistCredit.svelte");
const { setLanguage } = await import("../i18n.svelte");

const full: ImageCredit = {
  author: "Jane Doe",
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0",
  page_url: "https://commons.wikimedia.org/wiki/File:A.jpg",
};
const html = (credit: ImageCredit) => render(ArtistCredit, { props: { credit } }).body;

afterEach(() => setLanguage("de"));

describe("picture credit", () => {
  it("names the author and links the licence and the file", () => {
    const body = html(full);
    expect(body).toContain("Foto:");
    expect(body).toContain("Jane Doe,");
    expect(body).toMatch(/<a href="https:\/\/creativecommons.org\/licenses\/by-sa\/4.0" target="_blank" rel="noopener noreferrer"[^>]*>CC BY-SA 4.0<\/a>/);
    expect(body).toContain('href="https://commons.wikimedia.org/wiki/File:A.jpg"');
    expect(body).toContain(">Wikimedia Commons</a>");
  });

  it("leaves out what is not known and links nothing without an address", () => {
    const body = html({ author: null, license: "CC0", license_url: null, page_url: null });
    expect(body).not.toContain("<a ");
    expect(body).toContain("CC0");
    expect(body).toContain("Wikimedia Commons");
    expect(body).not.toContain("null");
  });

  it("says it in English", () => {
    setLanguage("en");
    expect(html(full)).toContain("Photo:");
  });
});
