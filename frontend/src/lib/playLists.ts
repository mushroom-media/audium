// Playing audium's own lists and the favourites from a play button (see playPlaylist.ts).
import { get, type AutoItem, type Page, type Track } from "./api";
import { player } from "./player.svelte";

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
