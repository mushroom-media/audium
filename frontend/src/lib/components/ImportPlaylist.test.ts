// The import dialog: its first step (choose a file) and the review of what was found.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const { default: ImportPlaylist } = await import("./ImportPlaylist.svelte");
const { default: ImportReview } = await import("./ImportReview.svelte");
const { default: ImportList } = await import("./ImportList.svelte");

const track = (id: number, title: string) => ({ id, title, artist: "Band", album: "Al", duration_ms: 1000 });
const preview = {
  format: "m3u" as const,
  name: "Road Trip",
  total: 40,
  found: 32,
  unsure: 2,
  missing: 6,
  entries: [
    { artist: "Band", title: "Song", status: "found" as const, track: track(1, "Song") },
    { artist: "Band", title: "Other (Remastered)", status: "unsure" as const, track: track(2, "Other") },
    { artist: "", title: "gone", status: "missing" as const, track: null },
  ],
};
const props = { preview, name: "Road Trip", busy: false, error: null as string | null, onsave: () => {}, onback: () => {}, oncancel: () => {} };
const review = (p: Partial<typeof props> = {}) => render(ImportReview, { props: { ...props, ...p } }).body;

describe("ImportPlaylist", () => {
  it("first asks for a file of the formats it reads, and says it needs no internet", () => {
    const body = render(ImportPlaylist, { props: { ondone: () => {} } }).body;
    expect(body).toContain('type="file"');
    expect(body).toContain(".m3u,.m3u8,.csv,.tsv,.txt,.xspf");
    expect(body).toContain("kein Internet");
    expect(body).toContain('for="import-file"');
  });
});

describe("ImportReview", () => {
  it("says how many were found, counting the unsure ones, and keeps the name", () => {
    const body = review();
    expect(body).toContain("34 von 40 gefunden");
    expect(body).toContain("2 davon bitte prüfen");
    expect(body).toContain('value="Road Trip"');
  });

  it("lists the unsure matches with a tick each, the title in the file and what was found", () => {
    const body = review();
    expect(body).toContain('id="unsure-1"');
    expect(body).toContain("checked");
    expect(body).toContain("Band – Other (Remastered)");
    expect(body).toContain("Gefunden: Band – Other");
  });

  it("folds the missing and the sure ones away until they are opened", () => {
    const body = review();
    expect(body).toContain("Nicht gefunden: 6");
    expect(body).toContain("Sicher gefunden: 32");
    expect(body).not.toContain("gone");
  });

  it("offers to create the playlist with the kept tracks", () => {
    expect(review()).toContain("Erstellen mit 2 Titel");
  });

  it("says what is wrong when nothing was found, and cannot be saved", () => {
    const body = review({ preview: { ...preview, found: 0, unsure: 0, missing: 1, entries: [preview.entries[2]] } });
    expect(body).toContain("Kein Titel gefunden");
    expect(body).toMatch(/<button class="btn primary" disabled/);
  });

  it("shows an error from saving", () => {
    expect(review({ error: "Nope" })).toContain('role="alert"');
  });
});

describe("ImportList", () => {
  it("lists the entries by what the library has, else by what the file says", () => {
    const body = render(ImportList, { props: { entries: preview.entries, label: "Titel" } }).body;
    expect(body).toContain('aria-label="Titel"');
    expect(body).toContain("Band – Song");
    expect(body).toContain("gone");
  });
});
