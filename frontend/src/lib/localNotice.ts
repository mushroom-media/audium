// The notice when a track of this device goes into a playlist of the server (ticket "gemeinsame
// Bibliothek"): the playlist then holds a placeholder, which only this device can play. Said once
// per playlist, as a status message (the toast is read out by screen readers, Overlays.svelte).

import { t } from "./i18n.svelte";
import { toast } from "./ui.svelte";
import { noticeDue, noticeShown } from "./placeholder";
import { DEVICE_BASE, onDevice } from "./trackRef";

/** Longer than the usual "done": it is a sentence to read. */
export const NOTICE_MS = 7000;

/** Says it, a moment after the confirmation of the add (a toast replaces the one before it). */
export function tellOnce(playlist: number, trackIds: readonly number[]) {
  const text = localNotice(playlist, trackIds);
  if (text) setTimeout(() => toast(text, NOTICE_MS), 2700);
}

/** The notice for adding `trackIds` to a playlist, or null when it is not due: no track of the
 * device among them, a playlist of the device itself (it holds them for real), or said before. */
export function localNotice(playlist: number | string, trackIds: readonly number[]): string | null {
  if (typeof playlist === "number" && playlist >= DEVICE_BASE) return null;
  if (!trackIds.some(onDevice) || !noticeDue(playlist)) return null;
  noticeShown(playlist);
  return t("Lokale Titel liegen nur auf diesem Gerät. Auf anderen Geräten werden sie nicht angezeigt oder gespielt.");
}
