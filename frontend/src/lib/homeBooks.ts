// How audiobooks show on the start page: the chips Alles | Musik | Hörbücher (when there are books),
// "Weiterhören" at the top, and which of the other sections stay. The page waits for what it needs
// to know (are there books, which were started) before it shows anything below the heading, so
// nothing moves when the answer arrives (no layout shift); a slow server does not hold it back for
// longer than `waited`.

import type { ContinueItem } from "./audiobook";
import type { HomeKind } from "./audiobookUi";

export interface BookInfo {
  /** How many books the library has. */
  total: number;
  started: ContinueItem[];
}

export interface HomeBooks {
  /** The rest of the page may show. */
  ready: boolean;
  /** What the albums list is asked for. */
  kind: HomeKind;
  chips: boolean;
  /** "Weiterhören" has books to show. */
  started: boolean;
  /** Played, radios and playlists (music) show. */
  music: boolean;
}

/** `on`: the user shows audiobooks (the setting) on a server. `info`: null while it loads. */
export function homeBooks(on: boolean, chosen: HomeKind, info: BookInfo | null, waited: boolean): HomeBooks {
  if (!on) return { ready: true, kind: "all", chips: false, started: false, music: true };
  const has = (info?.total ?? 0) > 0;
  // Without books the chips would be clutter: the page is as it was, whatever was chosen once.
  const kind = has ? chosen : "all";
  return {
    ready: info !== null || waited,
    kind,
    chips: has,
    started: has && kind !== "music" && (info?.started.length ?? 0) > 0,
    music: kind !== "audiobook",
  };
}
