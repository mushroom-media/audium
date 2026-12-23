// Who a playlist is by, the same everywhere: "von dir" for one's own, "von Anna" for a shared one,
// "von audium" for every playlist audium makes (auto-playlists, mixes, charts, saved mixes). The
// name "audium" is never translated.

import { plural } from "./format";
import { t } from "./i18n.svelte";

export const AUDIUM = "audium";

/** Playlists audium makes for a user, though they are rows of the user's own: the Rewind, the Mix der Woche. */
export const madeByAudium = (p: { kind?: string }) => p.kind === "rewind" || p.kind === "weekly_mix";

/** "von dir" / "von Anna" / "von audium". */
export function byLine(p: { role: string; kind?: string; owner: { display_name: string } }): string {
  if (madeByAudium(p)) return byAudium();
  return p.role === "owner" ? t("von dir") : t("von {name}", { name: p.owner.display_name });
}

export const byAudium = () => t("von {name}", { name: AUDIUM });

/** The line under a playlist's name in lists: "von audium · 50 Titel". */
export function subLine(by: string, tracks: number): string {
  return `${by} · ${plural(tracks, "Titel", "Titel")}`;
}
