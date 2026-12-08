import { describe, expect, it } from "vitest";
import type { AutoPlaylist } from "./api";
import { i18n } from "./i18n.svelte";
import {
  GROUPS,
  countryOf,
  decadeLabel,
  decadeOf,
  facetLists,
  facetTitle,
  facets,
  genreOf,
  inSeason,
  suggested,
} from "./discoverGroups";

const auto = (key: string, generator: AutoPlaylist["generator"] = "tag", name = key): AutoPlaylist => ({
  id: key.length * 1000 + key.charCodeAt(key.length - 1),
  key,
  generator,
  origin: "tags",
  detected_tracks: null,
  name,
  description: null,
  track_count: 20,
  duration_ms: 0,
  cover: null,
  generated_at: null,
  rule: null,
});

const LISTS = [
  auto("chart:nr1-de-1980s", "chart"),
  auto("chart:nr1-de-1984", "chart"),
  auto("chart:nr1-de-1960s", "chart"),
  auto("chart:nr1-uk-1980s", "chart"),
  auto("chart:grammy-song-of-the-year", "chart"),
  auto("decade:1980"),
  auto("decade:1900"),
  auto("genre:pop", "tag", "Pop"),
  auto("genre:jazz", "tag", "Jazz"),
  auto("genre-decade:pop:1980"),
  auto("genre-decade:pop:1960"),
  auto("family:rock", "family"),
  auto("rule:workout", "rule"),
  auto("sound:ambient", "sound"),
  auto("listmix:mix-party", "listmix"),
];
const ids = (lists: AutoPlaylist[]) => lists.map((a) => a.key);

describe("Entdecken: ways in by country, decade and genre", () => {
  it("reads them from the keys", () => {
    expect(countryOf("chart:nr1-de-1984")).toBe("de");
    expect(countryOf("chart:grammy-song-of-the-year")).toBeNull();
    expect(decadeOf("chart:nr1-de-1984")).toBe(1980);
    expect(decadeOf("chart:nr1-uk-1980s")).toBe(1980);
    expect(decadeOf("genre-decade:pop:1960")).toBe(1960);
    expect(decadeOf("decade:1900")).toBe(1900);
    expect(decadeOf("genre:pop")).toBeNull();
    expect(genreOf("genre-decade:hip-hop:1990")).toBe("hip-hop");
    expect(genreOf("genre:pop")).toBe("pop");
    expect(genreOf("family:rock")).toBeNull();
  });

  it("names decades like the server", () => {
    expect(decadeLabel(1980)).toBe("80er");
    expect(decadeLabel(1900)).toBe("1900er");
    expect(decadeLabel(2010)).toBe("2010er");
  });

  it("lists every country, decade and genre with its decades once, a playlist in several", () => {
    const f = facets(LISTS, "de-DE");
    expect(f.country.map((c) => [c.value, c.label, c.count])).toEqual([
      ["de", "Deutschland", 3],
      ["uk", "Vereinigtes Königreich", 1],
    ]);
    expect(f.decade.map((d) => [d.label, d.count])).toEqual([
      ["1900er", 1],
      ["60er", 2],
      ["80er", 5],
    ]);
    // Jazz has no decade playlists: it is a genre tile already, not a way in.
    expect(f.genre.map((g) => [g.value, g.label, g.count])).toEqual([["pop", "Pop", 3]]);
  });

  it("shows a country's charts in order of time, the decade before its years", () => {
    expect(ids(facetLists("country", "de", LISTS))).toEqual([
      "chart:nr1-de-1960s",
      "chart:nr1-de-1980s",
      "chart:nr1-de-1984",
    ]);
    expect(ids(facetLists("decade", "1980", LISTS))).toEqual([
      "chart:nr1-de-1980s",
      "chart:nr1-de-1984",
      "chart:nr1-uk-1980s",
      "decade:1980",
      "genre-decade:pop:1980",
    ]);
    expect(ids(facetLists("genre", "pop", LISTS))).toEqual(["genre:pop", "genre-decade:pop:1960", "genre-decade:pop:1980"]);
    expect(ids(facetLists("group", "moods", LISTS))).toEqual(["rule:workout"]);
    // A list's mix is a mix: with the mixes, not with the lists.
    expect(ids(facetLists("group", "mixes", LISTS))).toEqual(["listmix:mix-party"]);
    expect(facetLists("nothing", "x", LISTS)).toEqual([]);
  });

  it("titles the pages, and knows no others", () => {
    expect(facetTitle("country", "de", LISTS, "de-DE")).toBe("Deutschland");
    expect(facetTitle("decade", "1980", LISTS, "de-DE")).toBe("Die 80er");
    expect(facetTitle("genre", "pop", LISTS, "de-DE")).toBe("Pop");
    expect(facetTitle("group", "charts", LISTS, "de-DE")).toBe("Charts & Klassiker");
    expect(facetTitle("group", "nope", LISTS, "de-DE")).toBeNull();
    expect(facetTitle("decade", "80", LISTS, "de-DE")).toBeNull();
    expect(facetTitle("planet", "mars", LISTS, "de-DE")).toBeNull();
  });

  it("titles the pages in the user's language", () => {
    i18n.lang = "en";
    try {
      expect(facetTitle("group", "charts", LISTS, "en")).toBe("Charts & classics");
      expect(facetTitle("decade", "1980", LISTS, "en")).toBe("The 80s");
    } finally {
      i18n.lang = "de";
    }
  });

  it("knows no genre it has no playlist of, once the playlists are there", () => {
    expect(facetTitle("genre", "xyz", LISTS, "de-DE")).toBeNull();
    expect(facetTitle("genre", "xyz", [], "de-DE")).toBe("xyz"); // still loading
  });

  it("puts every playlist that is no genre in exactly one section", () => {
    for (const a of LISTS.filter((a) => !a.key.startsWith("genre:") && !a.key.startsWith("family:"))) {
      expect(GROUPS.filter((g) => g.test(a)).length, a.key).toBe(1);
    }
    expect(GROUPS.filter((g) => g.test(auto("genre:pop"))).length).toBe(0);
  });
});

describe("Entdecken: lists with a season", () => {
  const seasonal = (key: string, in_season: boolean | null): AutoPlaylist => ({
    ...auto(key, "chart"),
    season: in_season === null ? null : { from: "11-25", to: "12-26" },
    in_season,
  });
  const xmas = seasonal("chart:xmas", true);
  const summer = seasonal("chart:summer", false);
  const always = seasonal("chart:always", null);
  const old = auto("chart:nr1-de-1980s", "chart"); // from a server before seasons: no field at all

  it("suggests lists in their season and those without one, not those out of it", () => {
    expect(suggested([xmas, summer, always, old])).toEqual([xmas, always, old]);
  });

  it("puts only lists in their season up top", () => {
    expect([xmas, summer, always, old].filter(inSeason)).toEqual([xmas]);
  });

  it("leaves lists out of their season out of the overview pages too", () => {
    expect(facetLists("group", "charts", suggested([xmas, summer, always]))).toEqual([xmas, always]);
  });
});
