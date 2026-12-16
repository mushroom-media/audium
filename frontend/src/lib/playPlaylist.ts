// Plays a whole playlist without opening its menu: the play button on its cover, or a double
// click on it in the sidebar.
import { get, type AutoItem, type Page, type Track } from "./api";
import { tracksOf } from "./menuTracks";
import { player } from "./player.svelte";
import type { MenuSubject } from "./ui.svelte";

type PlaylistRef = Extract<MenuSubject, { kind: "playlist" }>["playlist"];

/** Plays the playlist from the top, like its menu's "play"; false if it has no playable tracks. */
export async function playPlaylist(playlist: PlaylistRef): Promise<boolean> {
  const list = await tracksOf({ kind: "playlist", playlist });
  if (!list.length) return false;
  const { id, name } = playlist;
  player.playTracks(list, null, null, { kind: "Playlist", name, path: `/playlists/${id}`, ref: `playlist:${id}` });
  return true;
}

/** The same for one of audium's playlists (auto-playlist, mix, chart). */
export async function playAuto(id: number, name: string): Promise<boolean> {
  const { items } = await get<{ items: AutoItem[] }>(`/autoplaylists/${id}/items`, { limit: 1000 });
  const list = items.flatMap((i) => (i.track ? [i.track] : []));
  if (!list.length) return false;
  player.playTracks(list, null, null, { kind: "Playlist", name, path: `/discover/${id}`, ref: `auto:${id}` });
  return true;
}

/** The favourite songs, like their page's play button. */
export async function playFavorites(): Promise<boolean> {
  const { items } = await get<Page<Track>>("/favorites/track", { offset: 0, limit: 500 });
  if (!items.length) return false;
  player.playTracks(items, null, null, { kind: "Playlist", name: "Lieblingssongs", path: "/favorites", ref: "favorites" });
  return true;
}
