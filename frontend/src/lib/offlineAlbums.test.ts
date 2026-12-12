// The library's albums offline (offlineAlbums.ts): without a filter only whole albums, with one
// (or a search, offlineSource.test.ts) also partly downloaded ones with their count; online the
// request and the cards stay as they were.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");
const { libraryAlbumParams, partLabel } = await import("./offlineAlbums");
const { i18n } = await import("./i18n.svelte");

const album = (partial?: { have: number; of: number | null }) => ({
  id: 9,
  title: "Album 9",
  artist: "Rine",
  artist_id: 1,
  year: 1998,
  track_count: 3,
  duration_ms: 0,
  compilation: false,
  added_at: 0,
  cover: null,
  ...(partial ? { partial } : {}),
});

afterEach(() => {
  i18n.lang = "de";
});

describe("what the library asks for its albums", () => {
  it("offline without a filter: only whole albums", () => {
    expect(libraryAlbumParams("title", "", true)).toEqual({ sort: "title", q: "", complete: 1 });
  });

  it("offline with a filter: all that match, whole or not", () => {
    expect(libraryAlbumParams("artist", "rine", true)).toEqual({ sort: "artist", q: "rine" });
  });

  it("an emptied filter brings back the whole albums only", () => {
    expect(libraryAlbumParams("title", "rine", true)).not.toHaveProperty("complete");
    expect(libraryAlbumParams("title", "", true)).toHaveProperty("complete", 1);
  });

  it("online: the same request as ever, with and without a filter", () => {
    expect(libraryAlbumParams("title", "", false)).toEqual({ sort: "title", q: "" });
    expect(libraryAlbumParams("year", "rine", false)).toEqual({ sort: "year", q: "rine" });
  });
});

describe("the card of a partly downloaded album", () => {
  it("says how many of how many tracks are there", () => {
    expect(partLabel(album({ have: 3, of: 12 }))).toBe("3 von 12 Titeln");
    i18n.lang = "en";
    expect(partLabel(album({ have: 3, of: 12 }))).toBe("3 of 12 tracks");
  });

  it("says how many are there when the album's size is not known", () => {
    expect(partLabel(album({ have: 1, of: null }))).toBe("nur 1 Titel");
    expect(partLabel(album({ have: 4, of: null }))).toBe("nur 4 Titel");
    i18n.lang = "en";
    expect(partLabel(album({ have: 1, of: null }))).toBe("only 1 track");
    expect(partLabel(album({ have: 4, of: null }))).toBe("only 4 tracks");
  });

  it("says nothing on a whole album, and online (no `partial` from the server)", () => {
    expect(partLabel(album())).toBeNull();
  });
});
