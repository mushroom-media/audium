// Where an auto-playlist's tracks come from, for the label on cards and the playlist page.

import type { AutoPlaylist } from "./api";
import type { IconName } from "./components/Icon.svelte";
import { msg, tn } from "./i18n.svelte";

export const ORIGINS: Record<AutoPlaylist["origin"], { label: string; icon: IconName }> = {
  // label is a translation key: shown with t(). The short label says enough; how audium got the
  // tracks ("from the tags of your files", ...) one can guess.
  tags: { label: msg("Tags"), icon: "tag" },
  features: { label: msg("Audio-Merkmale"), icon: "spark" },
  styles: { label: msg("Klangerkennung"), icon: "wave" },
  lists: { label: msg("Liste"), icon: "list" },
  custom: { label: msg("Eigene Regel"), icon: "edit" },
};

/** What the origin label does not say already: tracks of a tag playlist that sound recognition
 * added (they have no genre tag). Empty when there is nothing to add. */
export function originNote(a: AutoPlaylist): string {
  if (!a.detected_tracks) return "";
  return tn(a.detected_tracks, "{n} Titel per Klangerkennung zugeordnet|eins", "{n} Titel per Klangerkennung zugeordnet");
}
