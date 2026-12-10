// Plays a whole playlist without opening its menu: a double click on it in the sidebar.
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
