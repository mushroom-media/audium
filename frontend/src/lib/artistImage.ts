// The picture of an artist: what the admin's dialog (ArtistImage.svelte) says about where it comes
// from, why there is none, and the three things an admin can do. The server (services/artist_images.py)
// checks the rights again and keeps the music folder untouched.
import { ApiError, del, post, type ArtistImageState } from "./api";
import "./i18n/en.artistImages";
import { t } from "./i18n.svelte";
import { toast, ui } from "./ui.svelte";

/** Where the picture shown comes from (or that there is none). */
export function sourceText(s: Pick<ArtistImageState, "source" | "locked">): string {
  if (s.locked) return t("Entfernt: für diesen Künstler wird kein Bild mehr gesucht.");
  if (s.source === "upload") return t("Ein Bild, das ein Admin hochgeladen hat.");
  if (s.source === "folder") return t("Die Datei artist.jpg aus dem Künstlerordner.");
  if (s.source === "wikimedia") return t("Ein Bild von Wikimedia Commons.");
  return t("Kein eigenes Bild: es wird das Cover des neuesten Albums gezeigt.");
}

/** Why the search found no picture, for an artist that has none; "" when there is nothing to say. */
export function lookupHint(s: Pick<ArtistImageState, "source" | "locked" | "status" | "reason" | "search_on">): string {
  if (s.source || s.locked) return "";
  if (!s.search_on) return t("Die Bildsuche ist ausgeschaltet (Einstellungen > Schnittstellen).");
  if (s.status === null) return t("Dieser Künstler wurde noch nicht gesucht.");
  if (s.status === "error") return t("Die letzte Suche ist fehlgeschlagen und wird später wiederholt.");
  if (s.reason === "no_mbid") return t("Der Künstler ist nicht sicher bestimmt: keine MusicBrainz-ID in den Tags und kein eindeutiger Treffer.");
  if (s.reason === "no_wikidata") return t("MusicBrainz verweist auf keinen Wikidata-Eintrag.");
  if (s.reason === "unusable") return t("Das Bild bei Wikimedia Commons darf nicht verwendet werden (Lizenz, Größe oder Format).");
  return t("Wikidata hat kein Bild für diesen Künstler.");
}

/** Runs one change; tells the result and makes the artist page load again. null when it failed. */
async function change(run: () => Promise<ArtistImageState>, done: string): Promise<ArtistImageState | null> {
  try {
    const state = await run();
    ui.artistChanged++;
    toast(done);
    return state;
  } catch (e) {
    toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    return null;
  }
}

export const uploadArtistImage = (id: number, image: Blob) =>
  change(() => post<ArtistImageState>(`/artists/${id}/image`, image), t("Künstlerbild gespeichert"));

export const removeArtistImage = (id: number) => change(() => del<ArtistImageState>(`/artists/${id}/image`), t("Künstlerbild entfernt"));

export const searchArtistImageAgain = (id: number) =>
  change(() => post<ArtistImageState>(`/artists/${id}/image/search`), t("Das Bild wird wieder automatisch gesucht"));
