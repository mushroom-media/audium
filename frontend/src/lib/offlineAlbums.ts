// The library's albums offline (ticket "Offline-Bibliothek: zuerst nur komplett heruntergeladene
// Alben"): without a filter only the albums that are downloaded whole; with one also those of which
// only some tracks are there, their card saying how many (offlineSource.ts answers both). Online
// nothing of this applies: the request stays as it was.

import type { Album } from "./api";
import { tn } from "./i18n.svelte";

/** What the library asks for its albums (and their A–Z letters). */
export function libraryAlbumParams(sort: string, filter: string, offline: boolean): Record<string, string | number> {
  return offline && !filter ? { sort, q: filter, complete: 1 } : { sort, q: filter };
}

/** On the card of an album only partly downloaded: "3 von 12 Titeln", or "nur 3 Titel" when it is
 * not known how many it has. Null for any other album. */
export function partLabel(album: Album): string | null {
  const p = album.partial;
  if (!p) return null;
  if (p.of === null) return tn(p.have, "nur {n} Titel|eins", "nur {n} Titel");
  return tn(p.of, "{have} von {n} Titel", "{have} von {n} Titeln", { have: p.have });
}
