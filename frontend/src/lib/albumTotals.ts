// How many tracks albums have, learnt while online for the albums that have downloaded tracks.
// Offline the app only knows the tracks it has: with the size an album counts as downloaded when
// all its tracks came one by one (with playlists, say), and "3 of 12" is only said when it is true.

import { get } from "./api";

const key = (server: string) => `audium.albumTotals:${server}`;
/** Per run: a library of thousands of albums is learnt over a few starts, not at once. */
const PER_RUN = 40;

export function readTotals(server: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(key(server)) ?? "{}");
  } catch {
    return {};
  }
}

function write(server: string, totals: Record<string, number>) {
  try {
    localStorage.setItem(key(server), JSON.stringify(totals));
  } catch {
    /* full: the next run asks again */
  }
}

/** The albums among `ids` whose size is not known yet (and not given by an album download). */
export function unknownAlbums(ids: Iterable<number>, totals: Record<string, number>, known: Set<string> = new Set()): number[] {
  return [...new Set(ids)].filter((id) => totals[id] === undefined && !known.has(String(id)));
}

/** Asks the server for the size of albums not known yet; true when something was learnt. */
export async function learnTotals(server: string, ids: number[]): Promise<boolean> {
  const totals = readTotals(server);
  let learnt = false;
  for (const id of ids.slice(0, PER_RUN)) {
    try {
      const album = await get<{ track_count: number }>(`/albums/${id}`);
      totals[id] = album.track_count;
      learnt = true;
    } catch (e) {
      // Gone from the server: it has no size; anything else (offline again): stop, next time.
      if ((e as { status?: number }).status !== 404) break;
    }
  }
  if (learnt) write(server, totals);
  return learnt;
}
