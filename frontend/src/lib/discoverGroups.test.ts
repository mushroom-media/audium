import { describe, expect, it } from "vitest";
import type { AutoPlaylist, GenreFamily } from "./api";
import { i18n } from "./i18n.svelte";
import {
  GROUPS,
  SECTIONS,
  countryOf,
  decadeLabel,
  decadeOf,
  facetLists,
  facetTitle,
  facets,
  fitsHour,
  genreOf,
  inSeason,
  suggested,
  timeOfDayKey,
} from "./discoverGroups";

const auto = (key: string, generator: AutoPlaylist["generator"] = "tag", name = key, cover: string | null = null): AutoPlaylist => ({
  id: key.length * 1000 + key.charCodeAt(key.length - 1),
  key,
  generator,
  origin: "tags",
  detected_tracks: null,
  name,
  description: null,
  track_count: 20,
  duration_ms: 0,
  cover,
  generated_at: null,
  rule: null,
});

const LISTS = [
  auto("chart:nr1-de-1980s", "chart", "Nr. 1 DE 80er", "c-de80"),
  auto("chart:nr1-de-1984", "chart"),
  auto("chart:nr1-de-1960s", "chart"),
  auto("chart:nr1-uk-1980s", "chart"),
  auto("chart:grammy-song-of-the-year", "chart"),
  auto("decade:1980", "tag", "Die 80er", "c-80"),
  auto("decade:1900"),
  auto("chart:mix-party", "chart"),
  auto("chart:eurovision-winners", "chart"),
  auto("genre:pop", "tag", "Pop"),
  auto("genre:jazz", "tag", "Jazz"),
  auto("genre-decade:pop:1980"),
  auto("genre-decade:pop:1960"),
  auto("family:rock", "family", "Rock"),
  auto("genre:rock", "tag", "Rock"),
  auto("genre:brit-rock", "tag", "Brit-Rock"),
  auto("genre:punk", "tag", "Punk"),
  auto("genre-decade:brit-rock:1990"),
  auto("genre-decade:rock:1970"),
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

  it("lists every country and decade once as a tile, a playlist in several", () => {
    const f = facets(LISTS, "de-DE");
    expect(f.country.map((c) => [c.value, c.label, c.count, c.cover])).toEqual([
      ["de", "Deutschland", 3, null], // a country shows its flag
      ["uk", "Vereinigtes Königreich", 1, null],
    ]);
    expect(f.decade.map((d) => [d.label, d.count])).toEqual([
      ["1900er", 1],
      ["60er", 2],
      ["70er", 1],
      ["80er", 5],
      ["90er", 1],
    ]);
    // A decade's picture: its own playlist's cover, else the first one that has a cover, else none.
    expect(f.decade.map((d) => d.cover)).toEqual([null, null, null, "c-80", null]);
    expect(facets([auto("chart:nr1-de-1980s", "chart", "x", "c-de80"), auto("decade:1980")], "de-DE").decade[0].cover).toBe("c-de80");
  });

  it("shows a country's charts in order of time, the decade before its years", () => {
    expect(ids(facetLists("country", "de", LISTS))).toEqual(["chart:nr1-de-1960s", "chart:nr1-de-1980s", "chart:nr1-de-1984"]);
    expect(ids(facetLists("decade", "1980", LISTS))).toEqual([
      "chart:nr1-de-1980s",
      "chart:nr1-de-1984",
      "chart:nr1-uk-1980s",
      "decade:1980",
      "genre-decade:pop:1980",
    ]);
    expect(ids(facetLists("genre", "pop", LISTS))).toEqual(["genre:pop", "genre-decade:pop:1960", "genre-decade:pop:1980"]);
    expect(ids(facetLists("group", "moods", LISTS))).toEqual(["chart:mix-party", "rule:workout"]);
    // A list's mix is a mix: with the mixes, not with the lists.
    expect(ids(facetLists("group", "mixes", LISTS))).toEqual(["listmix:mix-party"]);
    expect(ids(facetLists("group", "charts", LISTS))).toEqual([
      "chart:nr1-de-1980s",
      "chart:nr1-de-1984",
      "chart:nr1-de-1960s",
      "chart:nr1-uk-1980s",
      "chart:grammy-song-of-the-year",
      "chart:eurovision-winners",
    ]);
    // An old address of a section that is now on the overview pages only still works.
    expect(ids(facetLists("group", "genre-decades", LISTS))).toContain("genre-decade:pop:1980");
    expect(facetLists("nothing", "x", LISTS)).toEqual([]);
  });

  it("titles the pages, and knows no others", () => {
    expect(facetTitle("country", "de", LISTS, "de-DE")).toBe("Deutschland");
    expect(facetTitle("decade", "1980", LISTS, "de-DE")).toBe("Die 80er");
    expect(facetTitle("genre", "pop", LISTS, "de-DE")).toBe("Pop");
    expect(facetTitle("group", "charts", LISTS, "de-DE")).toBe("Charts");
    expect(facetTitle("group", "moods", LISTS, "de-DE")).toBe("Stimmungen");
    expect(facetTitle("group", "nope", LISTS, "de-DE")).toBeNull();
    expect(facetTitle("decade", "80", LISTS, "de-DE")).toBeNull();
    expect(facetTitle("planet", "mars", LISTS, "de-DE")).toBeNull();
  });

  it("titles the pages in the user's language", () => {
    i18n.lang = "en";
    try {
      expect(facetTitle("group", "moods", LISTS, "en")).toBe("Moods");
      expect(facetTitle("decade", "1980", LISTS, "en")).toBe("The 80s");
    } finally {
      i18n.lang = "de";
    }
  });

  it("knows no genre it has no playlist of, once the playlists are there", () => {
    expect(facetTitle("genre", "xyz", LISTS, "de-DE")).toBeNull();
    expect(facetTitle("genre", "xyz", [], "de-DE")).toBe("xyz"); // still loading
  });

  it("puts every playlist in exactly one section of an overview page", () => {
    for (const a of LISTS) expect(SECTIONS.filter((g) => g.test(a)).length, a.key).toBe(1);
  });

  it("shows on Entdecken itself no genres, decades or genres of a decade: they are tiles", () => {
    const shown = LISTS.filter((a) => GROUPS.some((g) => g.test(a)));
    expect(ids(shown).filter((k) => /^(genre|family|decade|genre-decade):/.test(k))).toEqual([]);
    for (const a of shown) expect(GROUPS.filter((g) => g.test(a)).length, a.key).toBe(1);
    expect(GROUPS.map((g) => g.id)).not.toContain("genre-decades");
  });

  it("shows a broad genre with its genres and their decades", () => {
    const rock: GenreFamily = {
      name: "Rock",
      playlist: LISTS.find((a) => a.key === "family:rock")!,
      // Biggest first, as the server sends them.
      genres: ["genre:rock", "genre:punk", "genre:brit-rock"].map((k) => LISTS.find((a) => a.key === k)!),
      plays: 0,
    };
    expect(ids(facetLists("genre", "rock", LISTS, [rock]))).toEqual([
      "family:rock",
      "genre:rock",
      "genre:punk",
      "genre:brit-rock",
      "genre-decade:rock:1970",
      "genre-decade:brit-rock:1990",
    ]);
    expect(facetTitle("genre", "rock", LISTS, "de-DE", [rock])).toBe("Rock");
    // Without the broad genres (not loaded yet, or a genre of none): the genre alone.
    expect(ids(facetLists("genre", "rock", LISTS))).toEqual(["family:rock", "genre:rock", "genre-decade:rock:1970"]);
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

describe("Entdecken: the playlist for the time of day", () => {
  it("names Morgens from 5 to 11 o'clock and Abends from 17 to 23, nothing in between", () => {
    expect([4, 5, 11].map(timeOfDayKey)).toEqual([null, "rule:morning", "rule:morning"]);
    expect([12, 16, 17, 23].map(timeOfDayKey)).toEqual([null, null, "rule:evening", "rule:evening"]);
    expect(timeOfDayKey(0)).toBeNull();
  });

  it("fits only the playlist of the hour", () => {
    const morning = auto("rule:morning", "rule", "Morgens");
    const evening = auto("rule:evening", "rule", "Abends");
    expect([morning, evening].filter((a) => fitsHour(a, 8))).toEqual([morning]);
    expect([morning, evening].filter((a) => fitsHour(a, 20))).toEqual([evening]);
    expect([morning, evening].filter((a) => fitsHour(a, 14))).toEqual([]);
  });
});

describe("Entdecken: the artists of a country (Musik aus Schweden)", () => {
  const MUSIC = [auto("country:se", "country", "Musik aus Schweden"), auto("country:gb", "country", "Musik aus dem Vereinigten Königreich")];
  const ALL = [...LISTS, ...MUSIC];

  it("reads the country from the key, Britain as the lists call it", () => {
    expect(countryOf("country:se")).toBe("se");
    expect(countryOf("country:gb")).toBe("uk");
    expect(countryOf("country:swe")).toBeNull();
  });

  it("gives a country without charts a tile and joins the tile of one with charts", () => {
    const f = facets(ALL, "de-DE");
    expect(f.country.map((c) => [c.value, c.count])).toEqual([
      ["de", 3],
      ["se", 1], // no charts, only its artists
      ["uk", 2], // a chart and the artists
    ]);
  });

  it("shows the artists' playlist first on the country's page, before its charts", () => {
    expect(ids(facetLists("country", "uk", ALL))).toEqual(["country:gb", "chart:nr1-uk-1980s"]);
    const page = SECTIONS.map((g) => [g.id, ids(facetLists("country", "uk", ALL).filter(g.test))]).filter(([, l]) => l.length);
    expect(page).toEqual([
      ["country-music", ["country:gb"]],
      ["charts", ["chart:nr1-uk-1980s"]],
    ]);
  });

  it("keeps them out of the sections of Entdecken itself", () => {
    for (const a of MUSIC) {
      expect(GROUPS.some((g) => g.test(a))).toBe(false);
      expect(SECTIONS.filter((g) => g.test(a)).length).toBe(1);
    }
  });

  it("is no decade and no genre", () => {
    expect(decadeOf("country:se")).toBeNull();
    expect(genreOf("country:se")).toBeNull();
  });
});
