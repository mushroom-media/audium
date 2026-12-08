// Plays while offline (offlineSource.ts): kept on the device and reported when the server answers
// again (offlineMode.svelte.ts), with when they were (POST /history `played_at`), so recently
// played, statistics and the rewind count them. Per server; at most MAX kept, the oldest go first.

import { currentConnection, post } from "./api";

export interface OfflinePlay {
  /** Negative, so the player's "listened" report of it can be told from the server's ids. */
  id: number;
  track_id: number;
  played_ms: number;
  listened_ms: number | null;
  context: string | null;
  played_at: number;
}

const MAX = 2000;
const key = () => `audium.offlinePlays:${currentConnection()?.server ?? ""}`;

function read(): OfflinePlay[] {
  try {
    return JSON.parse(localStorage.getItem(key()) ?? "[]");
  } catch {
    return [];
  }
}

function write(plays: OfflinePlay[]) {
  try {
    localStorage.setItem(key(), JSON.stringify(plays.slice(-MAX)));
  } catch {
    /* full: the oldest plays are lost, playing goes on */
  }
}

/** A play offline (the player's POST /history): kept; its id for the later "listened". */
export function keepPlay(body: { track_id: number; played_ms?: number; listened_ms?: number | null; context?: string | null }, now = Date.now()): number {
  const plays = read();
  const id = -(Math.max(0, ...plays.map((p) => -p.id)) + 1);
  plays.push({ id, track_id: body.track_id, played_ms: body.played_ms ?? 0, listened_ms: body.listened_ms ?? null, context: body.context ?? null, played_at: now });
  write(plays);
  return id;
}

/** The player's POST /history/{id}/listened for a play kept offline: it only grows. */
export function keepListened(id: number, listenedMs: number) {
  const plays = read();
  const play = plays.find((p) => p.id === id);
  if (!play) return;
  play.listened_ms = Math.max(play.listened_ms ?? 0, listenedMs);
  write(plays);
}

let sending = false;

/** Reports the plays kept offline, oldest first; what the server took goes from the device. A
 * track the server no longer has (404) goes too, anything else stays for the next time. */
export async function sendPlays() {
  if (sending) return;
  sending = true;
  try {
    let plays = read();
    while (plays.length) {
      const p = plays[0];
      try {
        await post("/history", { track_id: p.track_id, played_ms: p.played_ms, listened_ms: p.listened_ms, context: p.context, played_at: p.played_at });
      } catch (e) {
        if ((e as { status?: number }).status !== 404) break;
      }
      plays = read().filter((x) => x.id !== p.id);
      write(plays);
    }
  } finally {
    sending = false;
  }
}
