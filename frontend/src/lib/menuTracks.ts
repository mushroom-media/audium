// The tracks a context menu acts on (play, queue, add to a playlist): albums and playlists load
// theirs when an entry is chosen, not when the menu opens.
import { get, type AlbumDetail, type PlaylistItem, type Track } from "./api";
import type { MenuSubject } from "./ui.svelte";

/** Like the play button of the playlist page: at most this many tracks of a playlist. */
export const PLAYLIST_PLAY_LIMIT = 2000;
const PAGE = 1000; // the most the items endpoint sends at once

export async function tracksOf(s: MenuSubject): Promise<Track[]> {
  switch (s.kind) {
    case "tracks":
      return s.tracks;
    case "album":
      return (await get<AlbumDetail>(`/albums/${s.album.id}`)).tracks;
    case "playlist":
      return playlistTracks(s.playlist.id);
    case "artist":
      return []; // an artist's menu plays a pool of their tracks instead
  }
}

/** The tracks that are there, in playlist order. */
async function playlistTracks(id: number): Promise<Track[]> {
  const items: PlaylistItem[] = [];
  while (items.length < PLAYLIST_PLAY_LIMIT) {
    const page = await get<{ items: PlaylistItem[]; total: number }>(`/playlists/${id}/items`, {
      offset: items.length,
      limit: Math.min(PAGE, PLAYLIST_PLAY_LIMIT - items.length),
    });
    items.push(...page.items);
    if (!page.items.length || items.length >= page.total) break;
  }
  return items.filter((i) => i.available).map((i) => i.track);
}
