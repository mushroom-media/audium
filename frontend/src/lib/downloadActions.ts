// Downloading and removing from the pages and menus (only in the app; loaded with import() where a
// menu or page offers it, so a browser never loads it). A set is what was chosen: an album, a
// playlist, a single track, the favorite songs. It is handed to the app's worker with its tracks
// as the server lists them now (lib/downloads.svelte.ts).

import { currentConnection, get, type Track } from "./api";
import { dl, downloadSettings, refreshDownloads, streamFor } from "./downloads.svelte";
import { browserCanPlay } from "./playback";
import { activeSource } from "./source.svelte";
import { downloads } from "./downloadState.svelte";
import { msg, t } from "./i18n.svelte";
import { tracksOf } from "./menuTracks";
import type { Playlist, PlaylistItem } from "./api";
import { toast, type MenuSubject } from "./ui.svelte";

export type SetKind = "album" | "playlist" | "track" | "favorites" | "auto" | "autodl";

/** The set a menu's subject downloads as, or null (an artist, several tracks). */
export function setOf(s: MenuSubject): { kind: SetKind; ref: string; name: string } | null {
  if (s.kind === "album") return { kind: "album", ref: String(s.album.id), name: s.album.title };
  if (s.kind === "playlist") return { kind: "playlist", ref: String(s.playlist.id), name: s.playlist.name };
  if (s.kind === "tracks" && s.download) return s.download;
  if (s.kind === "tracks" && s.tracks.length === 1) return { kind: "track", ref: String(s.tracks[0].id), name: s.tracks[0].title };
  return null;
}

/** Hands a set with its tracks to the worker; again later, it follows what the set holds then. */
/** What the app keeps of a playlist besides its name, to say who it is by when the server is away. */
export interface SetOwner {
  owner?: string;
  role?: string;
  playlistKind?: string;
}

export const ownerOf = (p: { owner?: { display_name: string; username: string }; role?: string; kind?: string }): SetOwner => ({
  owner: p.owner ? p.owner.display_name || p.owner.username : undefined,
  role: p.role,
  playlistKind: p.kind,
});

export async function downloadSet(kind: SetKind, ref: string, name: string, tracks: Track[], who: SetOwner = {}) {
  const server = currentConnection()?.server;
  if (!server) return;
  // Per track: an original the app cannot play comes converted (streamFor).
  const quality = downloadSettings().quality;
  const canPlay = browserCanPlay();
  const each = tracks.map((t) => ({ ...t, stream: streamFor(quality, canPlay, t) }));
  await dl("add", { server, kind, reference: ref, meta: { name, ...who }, tracks: each, stream: streamFor(quality, canPlay) });
  await refreshDownloads();
}

/** All of a playlist that is there, in its order: for a download no limit (playing stops at
 * 2000, menuTracks.ts), a long playlist is downloaded whole. */
async function playlistTracks(id: number): Promise<Track[]> {
  const items: PlaylistItem[] = [];
  for (;;) {
    const page = await get<{ items: PlaylistItem[]; total: number }>(`/playlists/${id}/items`, { offset: items.length, limit: 500 });
    items.push(...page.items);
    if (!page.items.length || items.length >= page.total) break;
  }
  return items.filter((i) => i.available).map((i) => i.track);
}

/** Downloads the subject (again: tracks that failed are tried anew, new ones come too). */
export async function startDownload(s: MenuSubject) {
  const set = setOf(s);
  if (!set) return;
  try {
    const tracks = s.kind === "playlist" ? await playlistTracks(s.playlist.id) : await tracksOf(s);
    // Nothing there to download (a playlist of tracks the server no longer has): no empty set
    // that would look downloaded.
    if (!tracks.length) return toast(t("Hier gibt es nichts herunterzuladen."));
    // A playlist: who it is by, for the line under its name offline.
    const who = s.kind === "playlist" ? ownerOf(await get<Playlist>(`/playlists/${s.playlist.id}`).catch(() => ({}))) : {};
    await downloadSet(set.kind, set.ref, set.name, tracks, who);
    toast(t("„{name}“ wird heruntergeladen", { name: set.name }));
  } catch {
    toast(t(msg("Der Download ließ sich nicht starten.")));
  }
}

/** From a menu or a page: downloads the subject, or takes its download away. */
export async function toggleDownload(s: MenuSubject) {
  const set = setOf(s);
  const server = currentConnection()?.server;
  if (!set || !server) return;
  if (!downloads.sets[`${set.kind}:${set.ref}`]) return startDownload(s);
  try {
    await dl("remove", { server, kind: set.kind, reference: set.ref });
    await refreshDownloads();
    toast(t("Download von „{name}“ entfernt", { name: set.name }));
  } catch {
    toast(t("Der Download ließ sich nicht entfernen."));
  }
}

/** The favorite songs, downloaded by themselves while the setting is on (Settings > Downloads):
 * as they are now, so one taken out of the favorites goes from the device too. */
let favoritesRun = 0;

export async function syncFavorites(ids: Set<number>) {
  const server = currentConnection()?.server;
  if (!server) return;
  // A later sync makes this one void: its tracks may come after the newer ones otherwise.
  const run = ++favoritesRun;
  if (!downloadSettings().favorites || !ids.size) {
    if (downloads.sets["favorites:tracks"]) {
      await dl("remove", { server, kind: "favorites", reference: "tracks" });
      await refreshDownloads();
    }
    return;
  }
  const tracks: Track[] = [];
  const all = [...ids];
  // In batches, as the player asks for them (a URL of thousands of ids would be too long).
  for (let i = 0; i < all.length; i += 100) {
    tracks.push(...(await get<Track[]>("/tracks/by-ids", { ids: all.slice(i, i + 100) })));
    if (run !== favoritesRun) return;
  }
  // Switched off meanwhile (Settings > Downloads): nothing more.
  if (run !== favoritesRun || !downloadSettings().favorites) return;
  await downloadSet("favorites", "tracks", t("Lieblingssongs"), tracks);
}

/** Downloaded sets as they are on the server now (at the start and when it is back): a playlist
 * or a mix that changed gets its new tracks, tracks it lost go. Albums, single tracks and the
 * favorites (they follow the hearts) stay as they are. */
export async function syncSets() {
  for (const key of Object.keys(downloads.sets)) {
    // Offline meanwhile: the downloads would answer (and know no mixes): stop, next time again.
    if (activeSource().kind !== "server") return;
    const [kind, ref] = key.split(":");
    try {
      if (kind === "playlist") {
        const meta = await get<Playlist>(`/playlists/${ref}`);
        await downloadSet("playlist", ref, meta.name, await playlistTracks(Number(ref)), ownerOf(meta));
      } else if (kind === "auto") {
        const [auto, items] = await Promise.all([
          get<{ name: string }>(`/autoplaylists/${ref}`),
          get<{ items: { track: Track | null }[] }>(`/autoplaylists/${ref}/items`, { limit: 1000 }),
        ]);
        await downloadSet(
          "auto",
          ref,
          auto.name,
          items.items.flatMap((i) => (i.track ? [i.track] : [])),
        );
      }
    } catch (e) {
      // Gone on the server (deleted, no longer shared): its download goes too. Only the server's
      // own 404, not one of the downloads after a switch to offline.
      if ((e as { status?: number }).status === 404 && activeSource().kind === "server") {
        const server = currentConnection()?.server;
        if (server) await dl("remove", { server, kind, reference: ref });
      }
    }
  }
  await refreshDownloads();
}
