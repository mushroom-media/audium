// Offline with downloads (the app with a server): when the server stays out of reach
// (link.svelte.ts), the pages answer from what is downloaded (offlineSource.ts) and say so;
// when it answers again, back to the server, "Wieder verbunden", and the page loads anew.
// Started with the downloads (downloads.svelte.ts), so only the app loads it.

import { currentConnection } from "./api";
import { dl } from "./downloads.svelte";
import { msg, t } from "./i18n.svelte";
import { link } from "./link.svelte";
import { hasDownloads, offlineSource, useCatalog, type Catalog } from "./offlineSource";
import { activeSource, serverSource, useSource } from "./source.svelte";
import { toast } from "./ui.svelte";

/** The notice while offline with downloads (App.svelte shows it as a status). */
export const OFFLINE_NOTICE = msg("Du bist offline – es werden nur heruntergeladene Titel angezeigt.");

/** Offline now: the downloads of the server answer, if there are any. */
export async function goOffline() {
  const server = currentConnection()?.server;
  if (!server || activeSource().kind !== "server") return;
  useCatalog(await dl<Catalog>("catalog", { server }));
  if (!hasDownloads() || !link.offline) return;
  useSource(offlineSource);
  link.epoch++;
}

/** The server answers again: everything is there again, without a restart. */
export function goOnline() {
  if (activeSource().kind !== "offline") return;
  useSource(serverSource);
  link.epoch++;
  toast(t("Wieder verbunden"));
}

let watching = false;

export function watchOffline() {
  if (watching) return;
  watching = true;
  $effect.root(() => {
    $effect(() => {
      if (link.offline) void goOffline().catch(() => {});
      else goOnline();
    });
  });
}
