// The album page names the source of a cover the server fetched, and only then.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }) });

const { kept } = vi.hoisted(() => ({ kept: new Map<string, unknown>() }));

vi.mock("../lib/router.svelte", () => ({
  router: { route: { name: "album", query: new URLSearchParams() } },
  recallEntry: (id: string) => kept.get(id),
  rememberEntry: (id: string, value: unknown) => kept.set(id, value),
  href: (path: string) => path,
  navigate: () => {},
  recallScroll: () => 0,
  rememberScroll: () => {},
}));

const { default: Album } = await import("./Album.svelte");
const { setLanguage } = await import("../lib/i18n.svelte");

const page = (extra: object) => {
  kept.set("album:5", {
    id: 5,
    title: "Record",
    artist: "Band",
    artist_id: 7,
    year: 2001,
    track_count: 0,
    duration_ms: 0,
    compilation: false,
    cover: null,
    cover_color: null,
    tracks: [],
    discs: [],
    ...extra,
  });
  return render(Album, { props: { id: "5" } }).body;
};

beforeEach(() => kept.clear());

describe("album page", () => {
  it("says where a fetched cover comes from", () => {
    expect(page({ cover_source: "online" })).toContain("Cover: Cover Art Archive");
    setLanguage("en");
    expect(page({ cover_source: "online" })).toContain("Cover: Cover Art Archive");
    setLanguage("de");
  });

  it("says nothing about a cover from the folder, the files or an admin", () => {
    expect(page({})).not.toContain("Cover Art Archive");
    expect(page({ cover_source: null })).not.toContain("Cover Art Archive");
  });
});
