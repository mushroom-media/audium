// A track whose file is missing says so in the row itself, not only through a paler colour or a
// tooltip (WCAG 1.4.1, 1.4.3): the words are in the row, in both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const { default: TrackRow } = await import("./TrackRow.svelte");
const { setLanguage } = await import("../i18n.svelte");

const track = {
  id: 1,
  title: "Song",
  artist: "Band",
  artist_id: 2,
  album: "Album",
  album_id: 3,
  track_no: 1,
  disc_no: 1,
  year: 2000,
  duration_ms: 1000,
  codec: "flac",
  bitrate: null,
  cover: null,
};
const html = (unavailable: boolean) => render(TrackRow, { props: { track, onplay: () => {}, unavailable } }).body;

afterEach(() => setLanguage("de"));

describe("TrackRow", () => {
  it("says in the row that the file is missing", () => {
    setLanguage("de");
    expect(html(true)).toContain("Datei fehlt");
    expect(html(true)).not.toContain('title="Datei fehlt');
  });

  it("says it in English too", () => {
    setLanguage("en");
    expect(html(true)).toContain("File missing");
  });

  it("says nothing for a track that is there", () => {
    setLanguage("de");
    expect(html(false)).not.toContain("Datei fehlt");
  });

  it("marks a track that lies on the device, quietly and for screen readers too (mixed library)", () => {
    setLanguage("de");
    const own = render(TrackRow, { props: { track: { ...track, origin: "device" as const }, onplay: () => {} } }).body;
    expect(own).toContain("Liegt auf diesem Gerät");
    expect(own).toContain('role="img"');
    expect(html(false)).not.toContain("Liegt auf diesem Gerät");
  });
});
