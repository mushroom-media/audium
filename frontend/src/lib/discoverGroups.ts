// How Entdecken sorts the auto-playlists: into sections by kind (GROUPS), and into countries,
// decades and genres (facets), shown as tiles that open an overview page each. All of it comes from
// the playlists' keys, e.g. "chart:nr1-de-1980s", "chart:nr1-de-1984", "decade:1980",
// "genre-decade:pop:1980", "country:se" (the artists from Sweden), so a playlist can be in several (a
// German chart of the 80s: Germany and the 80s). Which genres belong to a broad genre (Rock:
// Brit-Rock, Punk, …) comes from the server.
import type { AutoPlaylist, GenreFamily } from "./api";
import { msg, t } from "./i18n.svelte";

/** Entries per overview on Entdecken (phone and desktop alike); the rest is behind "Alle anzeigen". */
export const SECTION_LIMIT = 6;

/** Genre playlists live in the genre tiles and under "Alle Genres", not in these sections. */
export const isGenre = (a: AutoPlaylist) => a.key.startsWith("genre:") || a.key.startsWith("family:");

/** A list with a season (Christmas songs, …) in its time of the year: "Gerade passend". */
export const inSeason = (a: AutoPlaylist) => a.in_season === true;

/** The rule playlist for the time of day: "Morgens" from 5 to 11 o'clock, "Abends" from 17 to 23. */
export function timeOfDayKey(hour: number): string | null {
  if (hour >= 5 && hour < 12) return "rule:morning";
  if (hour >= 17 && hour < 24) return "rule:evening";
  return null;
}

/** The playlist for the hour of the day: "Gerade passend", like a list in its season. */
export const fitsHour = (a: AutoPlaylist, hour: number) => a.key === timeOfDayKey(hour);

/** What Entdecken suggests: everything but lists out of their season. Search still finds those. */
export const suggested = (lists: AutoPlaylist[]) => lists.filter((a) => a.in_season !== false);

export interface Group {
  id: string;
  title: string;
  test: (a: AutoPlaylist) => boolean;
}

/** The curated lists ("Oldschool Hip-Hop", "Party", …: data/lists/mix-*.json on the server) are
 * moods, not charts: only the lists' ids tell them apart. */
export const isCurated = (a: AutoPlaylist) => a.key.startsWith("chart:mix-");

/** Playlists of a decade, of a genre in one or of a country's artists ("Musik aus Schweden"): on the
 * overview pages of the decade, the genre and the country, not in a section of Entdecken. */
const isCountryMusic = (a: AutoPlaylist) => a.key.startsWith("country:");
const inDecades = (a: AutoPlaylist) => a.key.startsWith("decade:") || a.key.startsWith("genre-decade:") || isCountryMusic(a);

const KNOWN: Group[] = [
  // Number ones, Grammy, Eurovision.
  { id: "charts", title: msg("Charts"), test: (a) => a.generator === "chart" && !isCurated(a) },
  // The curated lists and the moods from the audio analysis (Workout, Chill, …).
  { id: "moods", title: msg("Stimmungen"), test: (a) => a.generator === "rule" || isCurated(a) },
  { id: "mixes", title: msg("Mixe aus deiner Bibliothek"), test: (a) => a.generator === "cluster" || a.generator === "listmix" },
  { id: "sound", title: msg("Klang-Mixe"), test: (a) => a.generator === "sound" && !isGenre(a) },
  { id: "custom", title: msg("Eigene Regeln"), test: (a) => a.generator === "custom" },
  { id: "styles", title: msg("Stile (Klangerkennung)"), test: (a) => a.key.startsWith("style:") },
];

/** The sections of Entdecken in their order; "more" takes what no other one does. Countries,
 * decades and genres are tiles there, each opening its overview page. */
export const GROUPS: Group[] = [...KNOWN, { id: "more", title: msg("Weitere"), test: (a) => !isGenre(a) && !inDecades(a) && !KNOWN.some((g) => g.test(a)) }];

/** The sections of an overview page: every playlist is in exactly one. A decade's page shows its
 * charts, the decade itself and its genres; a genre's page the genre, its genres and decades. */
export const SECTIONS: Group[] = [
  { id: "genres", title: msg("Genres"), test: isGenre },
  { id: "country-music", title: msg("Künstler aus dem Land"), test: isCountryMusic },
  ...KNOWN,
  { id: "decades", title: msg("Jahrzehnte"), test: (a) => a.key.startsWith("decade:") },
  { id: "genre-decades", title: msg("Genre & Jahrzehnt"), test: (a) => a.key.startsWith("genre-decade:") },
  { id: "more", title: msg("Weitere"), test: (a) => !isGenre(a) && !inDecades(a) && !KNOWN.some((g) => g.test(a)) },
];

export type FacetKind = "country" | "decade" | "genre";

/** "de" for a chart of Germany or the artists from there (the lists' country codes are lower case,
 * "uk" for Britain, which the artists' ISO code calls "gb"). */
export function countryOf(key: string): string | null {
  const code = /^chart:nr1-([a-z]{2})-\d{4}s?$/.exec(key)?.[1] ?? /^country:([a-z]{2})$/.exec(key)?.[1] ?? null;
  return code === "gb" ? "uk" : code;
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
  /** The tile's picture: a decade's own playlist, else its first one; none for a country (its flag). */
  cover: string | null;
}

/** The countries and decades there are playlists for, as tiles on Entdecken. */
export function facets(lists: AutoPlaylist[], locale: string): Record<"country" | "decade", Facet[]> {
  const found = (kind: FacetKind) => {
    const by = new Map<string, AutoPlaylist[]>();
    for (const a of lists) {
      const v = facetOf(kind, a.key);
      if (v != null) by.set(v, [...(by.get(v) ?? []), a]);
    }
    return [...by];
  };
  return {
    country: found("country")
      .map(([value, of]) => ({ value, label: countryName(value, locale), count: of.length, cover: null }))
      .sort((a, b) => a.label.localeCompare(b.label, locale)),
    decade: found("decade")
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([value, of]) => ({
        value,
        label: decadeLabel(Number(value)),
        count: of.length,
        cover: of.find((a) => a.key === `decade:${value}`)?.cover ?? of.find((a) => a.cover)?.cover ?? null,
      })),
  };
}

/** "rock" for the broad genre Rock (its playlist family:rock). */
export const familySlug = (f: GenreFamily) => f.playlist.key.replace(/^family:/, "");

/** The broad genre of an overview page's address, if it is one. */
export const familyOf = (value: string, families: GenreFamily[]) => families.find((f) => familySlug(f) === value) ?? null;

/** The title of an overview page, or null when there is no such way in. */
export function facetTitle(kind: string, value: string, lists: AutoPlaylist[], locale: string, families: GenreFamily[] = []): string | null {
  if (kind === "country") return /^[a-z]{2}$/.test(value) ? countryName(value, locale) : null;
  if (kind === "decade") return /^\d{4}$/.test(value) ? t("Die {d}", { d: decadeLabel(Number(value)) }) : null;
  // While the playlists load, a genre is called by its address.
  if (kind === "genre") {
    const name = familyOf(value, families)?.name ?? lists.find((a) => a.key === `genre:${value}`)?.name;
    return name ?? (!lists.length || lists.some((a) => genreOf(a.key) === value) ? value : null);
  }
  if (kind === "group") {
    const group = SECTIONS.find((g) => g.id === value);
    return group ? t(group.title) : null;
  }
  // All countries or all decades ("/discover/all/country").
  if (kind === "all") return value === "country" ? t("Länder") : value === "decade" ? t("Jahrzehnte") : null;
  return null;
}

const yearOf = (a: AutoPlaylist) => Number(/(\d{4})s?$/.exec(a.key)?.[1] ?? 0);

/** The playlists of an overview page: of a section, or of a country, decade or genre. A
 * country's in order of time. A broad genre's: the whole genre, its genres, then their decades. */
export function facetLists(kind: string, value: string, lists: AutoPlaylist[], families: GenreFamily[] = []): AutoPlaylist[] {
  if (kind === "group") {
    const group = SECTIONS.find((g) => g.id === value);
    return group ? lists.filter(group.test) : [];
  }
  if (kind === "genre") return genreLists(value, lists, familyOf(value, families));
  if (kind !== "country" && kind !== "decade") return [];
  const found = lists.filter((a) => facetOf(kind, a.key) === value);
  if (kind === "decade") return found;
  // Of the same year: the whole decade ("1980s") before a year in it ("1980").
  return found.sort((a, b) => yearOf(a) - yearOf(b) || Number(b.key.endsWith("s")) - Number(a.key.endsWith("s")));
}

function genreLists(value: string, lists: AutoPlaylist[], family: GenreFamily | null): AutoPlaylist[] {
  const slugs = new Set([value, ...(family?.genres.map((g) => g.key.replace(/^genre:/, "")) ?? [])]);
  const rank = (a: AutoPlaylist) => (a.key === `family:${value}` ? 0 : a.key === `genre:${value}` ? 1 : a.key.startsWith("genre:") ? 2 : 3);
  // The genres as big as the server sorts them (biggest first), the decades in order of time.
  const order = new Map(family?.genres.map((g, i) => [g.key, i]) ?? []);
  return lists
    .filter((a) => a.key === `family:${value}` || slugs.has(genreOf(a.key) ?? ""))
    .sort((a, b) => rank(a) - rank(b) || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0) || yearOf(a) - yearOf(b) || a.name.localeCompare(b.name));
}
