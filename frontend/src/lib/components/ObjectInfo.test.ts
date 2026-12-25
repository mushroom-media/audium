// The info of an album, a playlist and an artist, from what the menu already has; and the menu
// entries that open it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Album, Artist } from "../api";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubGlobal("window", { innerWidth: 1440, innerHeight: 900, addEventListener: () => {}, location: { href: "http://localhost/" } });

const { default: ObjectInfo } = await import("./ObjectInfo.svelte");
const { default: ContextMenu } = await import("./ContextMenu.svelte");
const { setLanguage } = await import("../i18n.svelte");
const { ui } = await import("../ui.svelte");

const album = {
  id: 1,
  title: "Blue",
  artist: "Joni",
  artist_id: 2,
  year: 1971,
  track_count: 10,
  duration_ms: 2_580_000,
  added_at: Date.UTC(2026, 0, 5, 12),
} as Album;
const owner = { id: 1, username: "jo", display_name: "Jo" };
const playlist = {
  id: 3,
  name: "Mix",
  cover: null,
  cover_preset: null,
  owner,
  visibility: "users" as const,
  description: "Für unterwegs",
  item_count: 1,
  duration_ms: 240_000,
};
const artist = { id: 2, name: "Joni", album_count: 3, track_count: 31 } as Artist;
const html = (subject: Parameters<typeof ObjectInfo>[1]["subject"]) => render(ObjectInfo, { props: { subject, onclose: () => {} } }).body;

afterEach(() => setLanguage("de"));

describe("object info", () => {
  it("tells an album's artist, year, tracks and length", () => {
    const body = html({ kind: "album", album });
    expect(body).toContain("Blue");
    expect(body).toContain("Joni");
    expect(body).toContain("1971");
    expect(body).toContain("10 Titel");
    expect(body).toContain("43 Min.");
  });

  it("leaves out an album's year when it has none", () => {
    expect(html({ kind: "album", album: { ...album, year: null } })).not.toContain("Jahr");
  });

  it("tells a playlist's owner, visibility, description, tracks and length", () => {
    const body = html({ kind: "playlist", playlist });
    expect(body).toContain("Jo");
    expect(body).toContain("Für andere Nutzer sichtbar");
    expect(body).toContain("Für unterwegs");
    expect(body).toContain("1 Titel");
    expect(body).toContain("4 Min.");
    expect(html({ kind: "playlist", playlist: { ...playlist, visibility: "private" } })).toContain("Privat");
  });

  it("shows only what a playlist's menu knows", () => {
    const body = html({ kind: "playlist", playlist: { id: 3, name: "Mix", cover: null, cover_preset: null } });
    expect(body).toContain("Mix");
    expect(body).not.toContain("Besitzer");
  });

  it("counts an artist's albums and tracks", () => {
    const body = html({ kind: "artist", artist });
    expect(body).toContain("Alben");
    expect(body).toContain(">31<");
  });

  it("speaks English", () => {
    setLanguage("en");
    const body = html({ kind: "playlist", playlist });
    expect(body).toContain("Owner");
    expect(body).toContain("Visible to other users");
    expect(body).toContain("1 track");
  });
});

describe("the menu entry 'Info'", () => {
  beforeEach(() => (ui.menu = null));
  const open = (subject: NonNullable<typeof ui.menu>["subject"]) => {
    ui.menu = { anchor: { x: 0, y: 0, above: 0, align: "end" }, label: "x", subject, returnFocus: null, opener: null, keyboard: false };
    return render(ContextMenu).body;
  };

  it("is in the menu of an album and of a playlist", () => {
    expect(open({ kind: "album", album })).toContain("Info");
    expect(open({ kind: "playlist", playlist })).toContain("Info");
  });

  it("is in an artist's menu without the server's data too", () => {
    expect(open({ kind: "artist", artist })).toContain("Info");
  });
});
