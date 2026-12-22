// The text of the info dialog of an artist (ArtistInfo.svelte): where the country comes from, and why
// there is none.
import { ApiError, put, type ArtistInfo } from "./api";
import { t } from "./i18n.svelte";
import { toast, ui } from "./ui.svelte";

/** Where a shown country comes from: by hand, from ListenBrainz or from MusicBrainz. */
export function countrySource(info: Pick<ArtistInfo, "country_source">): string {
  if (info.country_source === "manual") return t("von Hand gesetzt");
  return info.country_source === "listenbrainz" ? t("laut ListenBrainz") : t("laut MusicBrainz");
}

/** Why an artist has no country and what to do: the reason, then what the reader can do about it. */
export function noCountryHint(info: Pick<ArtistInfo, "lookup">, admin: boolean): string {
  const reason = {
    off: t("Der Abruf bei MusicBrainz ist ausgeschaltet (Einstellungen > Schnittstellen)."),
    waiting: t("Dieser Künstler wurde noch nicht bei MusicBrainz abgefragt, das geschieht im Hintergrund."),
    no_mbid: t("Es gibt keine MusicBrainz-ID in den Tags und keinen sicheren Treffer bei MusicBrainz."),
    ok: t("MusicBrainz kennt für diesen Künstler kein Land."),
    error: t("Die Abfrage bei MusicBrainz ist fehlgeschlagen und wird später wiederholt."),
  }[info.lookup];
  return `${reason} ${admin ? t("Du kannst das Land von Hand setzen.") : t("Ein Admin kann das Land von Hand setzen.")}`;
}

/** An admin sets the country (or, with null, takes the one set by hand back). Tells the result and
 * makes the artist page load again; false when it failed. */
export async function saveCountry(id: number, country: string | null): Promise<boolean> {
  try {
    await put<ArtistInfo>(`/artists/${id}/country`, { country });
    ui.artistChanged++;
    toast(country ? t("Land gespeichert") : t("Von Hand gesetztes Land entfernt"));
    return true;
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    return false;
  }
}
