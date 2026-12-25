// Offline with downloads (the app with a server): when the server stays out of reach
// (link.svelte.ts), the pages answer from what is downloaded (offlineSource.ts) and say so;
// when it answers again, back to the server, and the page loads anew (the shell says both,
// linkNotice.svelte.ts).
// Started with the downloads (downloads.svelte.ts), so only the app loads it.

import { currentConnection } from "./api";
import { readTotals, learnTotals, unknownAlbums } from "./albumTotals";
import { dl } from "./downloads.svelte";
import { link } from "./link.svelte";
import { hasDownloads, offlineSource, useCatalog, type Catalog } from "./offlineSource";
import { activeSource, serverSource, useSource } from "./source.svelte";
import { loadFavorites, loadPlaylists } from "./mine.svelte";
import { player } from "./player.svelte";
import { forgetEntries } from "./router.svelte";
import { catchUp } from "./downloads.svelte";

/** The pages, the sidebar's playlists and a waiting stream follow the new source. */
function switched() {
  forgetEntries();
  link.epoch++;
  void loadPlaylists().catch(() => {});
  void loadFavorites().catch(() => {});
  player.sourceChanged();
}

/** The downloaded tracks as they are now: they play from their files, also while the server
 * answers (api.ts, streamUrl). Again whenever the downloads changed (refreshDownloads). */
export async function refreshCatalog() {
  const server = currentConnection()?.server;
  if (!server) return;
  const catalog = await dl<Catalog>("catalog", { server });
  catalog.album_totals = readTotals(server);
  if (server === currentConnection()?.server) useCatalog(catalog);
  void learnSizes(server, catalog);
}

/** Online, with downloaded tracks of albums whose size is not known: asks for it, in the background. */
async function learnSizes(server: string, catalog: Catalog) {
  if (activeSource().kind !== "server") return;
  const known = new Set(catalog.sets.filter((s) => s.kind === "album").map((s) => s.ref));
  const todo = unknownAlbums(
    catalog.tracks.map((t) => t.album_id),
    catalog.album_totals ?? {},
    known,
  );
  if (!todo.length || !(await learnTotals(server, todo))) return;
  if (server === currentConnection()?.server) useCatalog({ ...catalog, album_totals: readTotals(server) });
}

/** Offline now: the downloads of the server answer, if there are any. */
export async function goOffline() {
  const server = currentConnection()?.server;
  if (!server || activeSource().kind !== "server") return;
  await refreshCatalog();
  if (!hasDownloads() || !link.offline) return;
  useSource(offlineSource);
  switched();
}

/** The server answers again: everything is there again, without a restart. */
export function goOnline() {
  if (activeSource().kind !== "offline") return;
  useSource(serverSource);
  switched();
  // What was played offline counts now (recently played, statistics, rewind), and playlists that
  // changed meanwhile follow.
  void catchUp();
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
