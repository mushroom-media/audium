import { describe, expect, it } from "vitest";
import { searchPlaylists } from "./playlistSearch";

const pl = (name: string, description: string | null = null) => ({ name, description });

describe("searchPlaylists", () => {
  const items = [pl("Charts 2024", "Die Hits aus Deutschland"), pl("Deutschland Rock"), pl("Jazz", null), pl("Café del Mar")];

  it("finds a playlist by a word in its description", () => {
    expect(searchPlaylists(items, "deutschland", 12).map((p) => p.name)).toEqual(["Deutschland Rock", "Charts 2024"]);
  });

  it("puts name hits before description-only hits", () => {
    const list = [pl("A", "Rock live"), pl("Rock Klassiker")];
    expect(searchPlaylists(list, "rock", 12).map((p) => p.name)).toEqual(["Rock Klassiker", "A"]);
  });

  it("needs every word, split between name and description", () => {
    expect(searchPlaylists(items, "charts deutschland", 12).map((p) => p.name)).toEqual(["Charts 2024"]);
    expect(searchPlaylists(items, "charts jazz", 12)).toEqual([]);
  });

  it("ignores case and accents", () => {
    expect(searchPlaylists(items, "CAFE", 12).map((p) => p.name)).toEqual(["Café del Mar"]);
    expect(searchPlaylists([pl("X", "Zürich Nächte")], "zurich nachte", 12)).toHaveLength(1);
  });

  it("copes with a missing description, an empty query and the limit", () => {
    expect(searchPlaylists(items, "jazz", 12)).toHaveLength(1);
    expect(searchPlaylists(items, "  ", 12)).toEqual([]);
    expect(searchPlaylists(items, "e", 2)).toHaveLength(2);
  });
});
