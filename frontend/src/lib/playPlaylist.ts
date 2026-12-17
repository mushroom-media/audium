// Plays a whole playlist without opening its menu: the play button on its cover, or a double
// click on it in the sidebar.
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

/** The next two load when first used: the start page needs them only after a click. */
export const playAuto = (id: number, name: string) => import("./playLists").then((m) => m.playAuto(id, name));
export const playFavorites = () => import("./playLists").then((m) => m.playFavorites());
