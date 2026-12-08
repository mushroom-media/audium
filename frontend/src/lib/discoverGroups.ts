// How Entdecken sorts the auto-playlists: into sections by kind (GROUPS), and into the ways in
// by country, decade and genre (facets). All of it comes from the playlists' keys, e.g.
// "chart:nr1-de-1980s", "chart:nr1-de-1984", "decade:1980", "genre-decade:pop:1980", so a
// playlist can be in several (a German chart of the 80s: Germany and the 80s).
import type { AutoPlaylist } from "./api";
import { msg, t } from "./i18n.svelte";

/** Entries per section on Entdecken; the rest is behind "Alle anzeigen". */
export const SECTION_LIMIT = 8;
export const SECTION_LIMIT_PHONE = 4;

/** Genre playlists live in the genre tiles and under "Alle Genres", not in these sections. */
export const isGenre = (a: AutoPlaylist) => a.key.startsWith("genre:") || a.key.startsWith("family:");

/** A list with a season (Christmas songs, …) in its time of the year: "Gerade passend". */
export const inSeason = (a: AutoPlaylist) => a.in_season === true;

/** What Entdecken suggests: everything but lists out of their season. Search still finds those. */
export const suggested = (lists: AutoPlaylist[]) => lists.filter((a) => a.in_season !== false);

export interface Group {
  id: string;
  title: string;
  test: (a: AutoPlaylist) => boolean;
}

const KNOWN: Group[] = [
  { id: "charts", title: msg("Charts & Klassiker"), test: (a) => a.generator === "chart" },
  { id: "moods", title: msg("Stimmung & Aktivität"), test: (a) => a.generator === "rule" },
  { id: "mixes", title: msg("Mixe aus deiner Bibliothek"), test: (a) => a.generator === "cluster" || a.generator === "listmix" },
  { id: "sound", title: msg("Klang-Mixe"), test: (a) => a.generator === "sound" && !isGenre(a) },
  { id: "custom", title: msg("Eigene Regeln"), test: (a) => a.generator === "custom" },
  { id: "styles", title: msg("Stile (Klangerkennung)"), test: (a) => a.key.startsWith("style:") },
  { id: "decades", title: msg("Jahrzehnte"), test: (a) => a.key.startsWith("decade:") },
  { id: "genre-decades", title: msg("Genre & Jahrzehnt"), test: (a) => a.key.startsWith("genre-decade:") },
];

/** The sections in their order; "more" takes what no other one does. */
export const GROUPS: Group[] = [
  ...KNOWN,
  { id: "more", title: msg("Weitere"), test: (a) => !isGenre(a) && !KNOWN.some((g) => g.test(a)) },
];

export type FacetKind = "country" | "decade" | "genre";

/** "de" for a chart of Germany (the lists' country codes are lower case, "uk" for Britain). */
export function countryOf(key: string): string | null {
  return /^chart:nr1-([a-z]{2})-\d{4}s?$/.exec(key)?.[1] ?? null;
}

/** 1980 for a playlist of the 80s or of a year in them. */
export function decadeOf(key: string): number | null {
  const m = /^chart:nr1-[a-z]{2}-(\d{4})s?$/.exec(key) ?? /^(?:decade|genre-decade:[^:]+):(\d{4})$/.exec(key);
  return m ? Math.floor(Number(m[1]) / 10) * 10 : null;
}

/** "pop" for "Pop der 80er" (genre-decade:pop:1980) and for the genre playlist itself (genre:pop). */
export function genreOf(key: string): string | null {
  return /^genre-decade:([^:]+):\d{4}$/.exec(key)?.[1] ?? /^genre:(.+)$/.exec(key)?.[1] ?? null;
}

export function facetOf(kind: FacetKind, key: string): string | null {
  const value = kind === "country" ? countryOf(key) : kind === "decade" ? decadeOf(key) : genreOf(key);
  return value == null ? null : String(value);
}

/** "80er" / "80s"; the 1900s keep their century, since "00er" means either (like the server). */
export function decadeLabel(decade: number): string {
  return t("{d}er", { d: decade < 2000 && decade % 100 ? String(decade).slice(2) : String(decade) });
}

export function countryName(code: string, locale: string): string {
  const region = code === "uk" ? "GB" : code.toUpperCase();
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(region) ?? region;
  } catch {
    return region;
  }
}

export interface Facet {
  value: string;
  label: string;
  count: number;
}

/** The countries, decades and genres there are playlists for. A genre is a way in only with
 * playlists of its decades: the genre itself is a tile already. */
export function facets(lists: AutoPlaylist[], locale: string): Record<FacetKind, Facet[]> {
  const count = (kind: FacetKind, only?: (a: AutoPlaylist) => boolean) => {
    const n = new Map<string, number>();
    for (const a of lists) {
      const v = facetOf(kind, a.key);
      if (v != null && (!only || only(a))) n.set(v, (n.get(v) ?? 0) + 1);
    }
    return n;
  };
  const genreNames = new Map(lists.filter((a) => a.key.startsWith("genre:")).map((a) => [a.key.slice(6), a.name]));
  const withDecades = count("genre", (a) => a.key.startsWith("genre-decade:"));
  const genreCount = count("genre");
  return {
    country: [...count("country")]
      .map(([value, n]) => ({ value, label: countryName(value, locale), count: n }))
      .sort((a, b) => a.label.localeCompare(b.label, locale)),
    decade: [...count("decade")]
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([value, n]) => ({ value, label: decadeLabel(Number(value)), count: n })),
    genre: [...withDecades.keys()]
      .map((value) => ({ value, label: genreNames.get(value) ?? value, count: genreCount.get(value) ?? 0 }))
      .sort((a, b) => a.label.localeCompare(b.label, locale)),
  };
}

/** The title of an overview page, or null when there is no such way in. */
export function facetTitle(kind: string, value: string, lists: AutoPlaylist[], locale: string): string | null {
  if (kind === "country") return /^[a-z]{2}$/.test(value) ? countryName(value, locale) : null;
  if (kind === "decade") return /^\d{4}$/.test(value) ? t("Die {d}", { d: decadeLabel(Number(value)) }) : null;
  // While the playlists load, a genre is called by its address.
  if (kind === "genre") {
    const name = lists.find((a) => a.key === `genre:${value}`)?.name;
    return name ?? (!lists.length || lists.some((a) => genreOf(a.key) === value) ? value : null);
  }
  if (kind === "group") {
    const group = GROUPS.find((g) => g.id === value);
    return group ? t(group.title) : null;
  }
  return null;
}

/** The playlists of an overview page: of a section, or of a country, decade or genre. A
 * country's and a genre's in order of time. */
export function facetLists(kind: string, value: string, lists: AutoPlaylist[]): AutoPlaylist[] {
  if (kind === "group") {
    const group = GROUPS.find((g) => g.id === value);
    return group ? lists.filter(group.test) : [];
  }
  if (kind !== "country" && kind !== "decade" && kind !== "genre") return [];
  const found = lists.filter((a) => facetOf(kind, a.key) === value);
  if (kind === "decade") return found;
  const year = (a: AutoPlaylist) => Number(/(\d{4})s?$/.exec(a.key)?.[1] ?? 0);
  // Of the same year: the whole decade ("1980s") before a year in it ("1980").
  return found.sort((a, b) => year(a) - year(b) || Number(b.key.endsWith("s")) - Number(a.key.endsWith("s")));
}
