// A list entry the library does not have says so in words on a phone too, where the long label is
// hidden (WCAG 1.4.1), in both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: MissingRow } = await import("./MissingRow.svelte");
const { setLanguage } = await import("../i18n.svelte");

const html = (reason?: string | null) => render(MissingRow, { props: { n: 4, title: "Lied", artist: "Band", reason } }).body;

afterEach(() => setLanguage("de"));

describe("MissingRow", () => {
  it("shows the entry and says the file is missing", () => {
    setLanguage("de");
    const body = html("Platz 4");
    for (const text of ["Lied", "Band", "Platz 4", "Datei fehlt", "Nicht in deiner Bibliothek"]) expect(body).toContain(text);
  });

  it("says it in English too", () => {
    setLanguage("en");
    expect(html()).toContain("File missing");
  });
});
