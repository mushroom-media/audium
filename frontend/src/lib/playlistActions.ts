// What the "…" menu in a playlist page's header offers beyond playing and queueing: for one's own
// playlists (Playlist.svelte) and for the ones audium makes (AutoPlaylist.svelte).

import { t } from "./i18n.svelte";
import type { MenuAction } from "./ui.svelte";

export function playlistActions(
  p: {
    isOwner: boolean;
    isSmart: boolean;
    /** Filled by audium (smart playlists, Rewinds): renaming only, no filling anew. */
    isFixed: boolean;
    /** The source has other users to share with. */
    canShare: boolean;
    /** Filling with filters needs the server's rules: on the device, renaming only. */
    canFilter: boolean;
    /** Someone else's playlist that can be taken off one's own list. */
    canLeave: boolean;
  },
  run: Record<"share" | "rule" | "edit" | "rename" | "describe" | "remove" | "leave", () => void>,
): MenuAction[] {
  if (!p.isOwner) return p.canLeave ? [{ icon: "close", label: t("Aus meiner Liste entfernen"), run: run.leave }] : [];
  const actions: MenuAction[] = [];
  if (p.canShare) actions.push({ icon: "share", label: t("Teilen"), run: run.share });
  if (p.isSmart) actions.push({ icon: "spark", label: t("Regel"), run: run.rule });
  actions.push(
    p.isFixed || !p.canFilter
      ? { icon: "edit", label: t("Umbenennen"), run: run.rename }
      : // Name and, for a playlist filled automatically, its filters (fill it anew).
        { icon: "edit", label: t("Bearbeiten"), run: run.edit },
  );
  actions.push({ icon: "list", label: t("Beschreibung"), run: run.describe });
  actions.push({ icon: "trash", label: t("Löschen"), run: run.remove });
  return actions;
}

export function autoPlaylistActions(
  a: {
    /** Saving is possible (not the demo, and saved already or there is something to play). */
    canSave: boolean;
    saved: boolean;
    isAdmin: boolean;
    published: boolean;
    coverChangeable: boolean;
    /** Made from a rule of the admin's own: its rule can be changed, and it can be deleted. */
    custom: boolean;
  },
  run: Record<"save" | "publish" | "withdraw" | "access" | "rename" | "cover" | "rule" | "excluded" | "remove", () => void>,
): MenuAction[] {
  const actions: MenuAction[] = [];
  if (a.canSave) {
    actions.push(
      a.saved ? { icon: "check", label: t("Nicht mehr speichern"), run: run.save } : { icon: "plus", label: t("Als Playlist speichern"), run: run.save },
    );
  }
  if (!a.isAdmin) return actions;
  actions.push(a.published ? { icon: "close", label: t("Zurückziehen"), run: run.withdraw } : { icon: "check", label: t("Veröffentlichen"), run: run.publish });
  actions.push({ icon: "users", label: t("Zugriff"), run: run.access });
  actions.push({ icon: "edit", label: t("Umbenennen"), run: run.rename });
  if (a.coverChangeable) actions.push({ icon: "image", label: t("Cover ändern"), run: run.cover });
  if (a.custom) actions.push({ icon: "spark", label: t("Regel bearbeiten"), run: run.rule });
  actions.push({ icon: "list", label: t("Entfernte Titel"), run: run.excluded });
  actions.push({ icon: "trash", label: a.custom ? t("Löschen") : t("Ausblenden"), run: run.remove });
  return actions;
}
