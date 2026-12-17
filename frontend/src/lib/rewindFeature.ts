// The year's Rewind is put forward like the seasonal playlists: from the day it was made until
// 15 January, and in its first week with a block of its own on the start page.

import type { Playlist } from "./api";

const FIRST_WEEK_MS = 7 * 24 * 3_600_000;

/** Until the end of 15 January after its year. It is made in December; one made only in the new
 * year (the server was updated late) is last year's and ends on the same day. */
function featuredUntil(createdAt: number): number {
  const made = new Date(createdAt);
  const year = made.getMonth() === 11 ? made.getFullYear() + 1 : made.getFullYear();
  return new Date(year, 0, 16).getTime();
}

/** The user's own Rewind that is featured today, or null. */
export function featuredRewind(playlists: Playlist[], now = Date.now()): Playlist | null {
  const due = playlists.filter((p) => p.kind === "rewind" && p.role === "owner" && now < featuredUntil(p.created_at));
  return due.sort((a, b) => b.created_at - a.created_at)[0] ?? null;
}

export const isNewRewind = (p: Playlist, now = Date.now()) => now - p.created_at < FIRST_WEEK_MS;
