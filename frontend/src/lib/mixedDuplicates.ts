// When something of the device is "the same" as something of the server (ticket "gemeinsame
// Bibliothek", decided on 2026-12-15: the server's wins, only one is in the list).
//
// The rule: an album of the device is the server's album when its album artist and its title are
// the same after the server's own normalising (accents, case, spaces; mixedOrder.sortKey). Its
// tracks then do not show twice: the device's tracks of such an album are left out. An artist of
// the device with the name of an artist of the server is that artist.
//
// Why albums and not single tracks: the app may ask nothing of the server about the device's
// music (no tags go there), so it compares with what it reads from the server, and an index of
// all albums is small (one request per 500) where an index of all tracks is not. It also keeps the
// numbers of a list stable: what is left out is known before the first page is shown, so the
// positions of the virtual list do not shift while one scrolls. A track that lies on the device
// in an album the server does not have, or has with other tags, shows up on its own; the filter
// "this device only" shows everything of the device, twins too.

import { nameKey, sortKey } from "./mixedOrder";

export interface AlbumLike {
  id: number;
  title: string;
  artist: string;
}

export interface ArtistLike {
  id: number;
  name: string;
}

export const albumKey = (a: { title: string; artist: string }): string => `${nameKey(a.artist)}|${sortKey(a.title)}`;

/** What of the server's library the device's is compared with. */
export interface ServerIndex {
  albums: Set<string>;
  /** Artists of the server by their name key. */
  artists: Map<string, number>;
}

type Pager = (path: string, params: Record<string, number | string>) => Promise<{ items: unknown[]; total: number | null }>;

const PAGE = 500;

/** Reads every album and artist of the server, a page at a time. */
export async function loadServerIndex(page: Pager): Promise<ServerIndex> {
  const index: ServerIndex = { albums: new Set(), artists: new Map() };
  for (let offset = 0; ; offset += PAGE) {
    const r = await page("/albums", { sort: "title", offset, limit: PAGE });
    for (const a of r.items as AlbumLike[]) index.albums.add(albumKey(a));
    if (r.items.length < PAGE || (r.total !== null && offset + PAGE >= r.total)) break;
  }
  for (let offset = 0; ; offset += PAGE) {
    const r = await page("/artists", { role: "all", offset, limit: PAGE });
    for (const a of r.items as ArtistLike[]) index.artists.set(nameKey(a.name), a.id);
    if (r.items.length < PAGE || (r.total !== null && offset + PAGE >= r.total)) break;
  }
  return index;
}

/** The device's albums that are the server's (their ids). */
export function twinAlbums(deviceAlbums: readonly AlbumLike[], index: ServerIndex): Set<number> {
  return new Set(deviceAlbums.filter((a) => index.albums.has(albumKey(a))).map((a) => a.id));
}

/** The device's artists that are the server's: device id -> the server's id. */
export function twinArtists(deviceArtists: readonly ArtistLike[], index: ServerIndex): Map<number, number> {
  const out = new Map<number, number>();
  for (const a of deviceArtists) {
    const server = index.artists.get(nameKey(a.name));
    if (server !== undefined) out.set(a.id, server);
  }
  return out;
}
