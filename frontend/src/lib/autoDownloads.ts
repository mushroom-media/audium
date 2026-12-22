// Automatic downloads (ticket "Apps: Automatische Downloads"): only in the app. Per device a space
// (GB) that the app fills by itself with tracks the server suggests for it
// (POST /discover/auto-downloads: about 70 % familiar, 30 % to discover, never a track the app has
// already). The suggestion is one set of the app's downloads (kind `autodl`), kept apart from the
// own downloads; a track that an own set holds as well stays when the automatic set lets it go.
// Once a week the tracks that were played are replaced first; the app does this while it runs.

import { currentConnection, post, type Track } from "./api";
import { downloads } from "./downloadState.svelte";
import { dl, refreshDownloads } from "./downloads.svelte";
import { t } from "./i18n.svelte";
import { activeSource } from "./source.svelte";

export interface AutoSettings {
  enabled: boolean;
  /** The space in GB (1 GB = 1,000,000,000 bytes, as the server counts). */
  gb: number;
  /** When the set was filled and exchanged last (ms); null: never. */
  lastRun: number | null;
}

export const AUTO_GB = [1, 2, 5, 10] as const;
const KEY = "audium.autoDownloads";
const DEFAULTS: AutoSettings = { enabled: false, gb: 2, lastRun: null };
const WEEK_MS = 7 * 24 * 3600 * 1000;
export const AUTO_SET = "autodl:tracks";

export function autoSettings(): AutoSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveAutoSettings(changes: Partial<AutoSettings>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...autoSettings(), ...changes }));
  } catch {
    /* private mode */
  }
}

/** A track of the automatic set as the app's database knows it (downloads.rs `auto_state`). */
export interface AutoRow {
  id: number;
  state: string;
  /** Bytes on the device (0 until it is loaded). */
  bytes: number;
  /** The track as the server listed it in the suggestion, with its `size`. */
  track: Track & { size?: number };
  heard: boolean;
  /** Another set (an own download) holds it as well. */
  owned: boolean;
}

interface Suggestion {
  tracks: (Track & { size: number })[];
}

/** The space a track takes: its file once loaded, else the size the server listed. */
const used = (r: AutoRow) => (r.state === "done" ? r.bytes : (r.track.size ?? 0));

/** What stays of the automatic set. Tracks an own download holds are the user's now and leave the
 * set; failed ones are replaced. On an exchange everything heard is `replaceable`: it goes only as
 * far as the server has others to put in its place (syncAutoDownloads), so a small library does not
 * shrink the set week by week. If the set is over its space (a smaller one was chosen), the last
 * tracks go. `free` is what is left to fill, with the replaceable ones counted as gone. */
export function planAuto(rows: AutoRow[], limitBytes: number, exchange: boolean): { keep: AutoRow[]; replaceable: AutoRow[]; dropped: number[]; free: number } {
  const dropped = rows.filter((r) => !r.owned && r.state === "failed").map((r) => r.id);
  const replaceable = rows.filter((r) => !r.owned && r.state !== "failed" && exchange && r.heard);
  const keep = rows.filter((r) => !r.owned && !dropped.includes(r.id) && !replaceable.includes(r));
  let total = keep.reduce((sum, r) => sum + used(r), 0);
  while (total > limitBytes && keep.length) {
    const last = keep.pop()!;
    dropped.push(last.id);
    total -= used(last);
  }
  return { keep, replaceable, dropped, free: limitBytes - total };
}

/** Whether the weekly exchange is due. */
export function exchangeDue(lastRun: number | null, now: number): boolean {
  return lastRun === null || now - lastRun >= WEEK_MS;
}

/** The ids the server must not suggest. Its list takes 50,000 at most (`AutoDownloadsIn`): the
 * tracks of the set and those just let go come first, then the other downloads. Beyond that limit
 * the server may suggest a track the app has; adding it again changes nothing on the device. */
const MAX_EXCLUDE = 50_000;

/** Runs one after the other: a change of the settings or the button "Empty" during a sync waits for
 * it, and then sees its result (a sync cannot bring back what was just removed). */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job);
  chain = run.catch(() => {});
  return run;
}

export type SyncResult = "off" | "skipped" | "done" | "failed";

/** Fills and exchanges the automatic downloads: switched off, the set goes; on, it is made up once
 * a week (or at once with `force`, after the space was changed) from the server's suggestion.
 * Nothing changes if the server cannot be asked. Returns what it did. */
export function syncAutoDownloads(force = false, now = Date.now()): Promise<SyncResult> {
  return serial(() => sync(force, now));
}

async function sync(force: boolean, now: number): Promise<SyncResult> {
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return "skipped";
  const server = currentConnection()?.server;
  // Only with the server there: offline the downloads answer, and they cannot suggest anything.
  if (!server || activeSource().kind !== "server") return "skipped";
  const settings = autoSettings();
  try {
    if (!settings.enabled) {
      if (downloads.sets[AUTO_SET]) {
        await dl("remove", { server, kind: "autodl", reference: "tracks" });
        await refreshDownloads();
      }
      return "off";
    }
    const due = exchangeDue(settings.lastRun, now);
    if (!due && !force) return "skipped";
    const state = await dl<{ tracks: AutoRow[]; known: number[] }>("auto_state", { server });
    const { keep, replaceable, dropped, free } = planAuto(state.tracks, settings.gb * 1e9, due);
    let added: Suggestion["tracks"] = [];
    if (free >= 1e6) {
      // Everything the app has, and what is let go: the server fills the space with others.
      const first = [...dropped, ...replaceable.map((r) => r.id), ...keep.map((r) => r.id)];
      const exclude = [...new Set([...first, ...state.known])].slice(0, MAX_EXCLUDE);
      added = (await post<Suggestion>("/discover/auto-downloads", { limit_mb: Math.floor(free / 1e6), exclude })).tracks;
    }
    // What the server could not replace stays, as far as it fits: heard tracks go only for others.
    let room = free - added.reduce((sum, a) => sum + a.size, 0);
    const stay = replaceable.filter((r) => {
      if (used(r) > room) return false;
      room -= used(r);
      return true;
    });
    const tracks = [...keep.map((r) => r.track), ...stay.map((r) => r.track), ...added];
    if (tracks.length) {
      const { downloadSet } = await import("./downloadActions");
      await downloadSet("autodl", "tracks", t("Automatische Downloads"), tracks);
    } else if (state.tracks.length) {
      await dl("remove", { server, kind: "autodl", reference: "tracks" });
      await refreshDownloads();
    }
    if (due) saveAutoSettings({ lastRun: now });
    return "done";
  } catch {
    return "failed";
  }
}

/** A change in Settings > Downloads: switching on fills at once, switching off empties, a new space
 * is made up at once (a smaller one trims the set, a bigger one is filled). */
export function applyAutoSettings(changes: Partial<Pick<AutoSettings, "enabled" | "gb">>): Promise<SyncResult> {
  saveAutoSettings(changes.enabled ? { ...changes, lastRun: null } : changes);
  return syncAutoDownloads(true);
}

/** The button "Empty": the automatic downloads go (false: it did not work). They are filled again with the next weekly
 * exchange (or when the feature is switched on again). */
export function clearAutoDownloads(now = Date.now()): Promise<boolean> {
  return serial(async () => {
    const server = currentConnection()?.server;
    if (!server) return false;
    try {
      await dl("remove", { server, kind: "autodl", reference: "tracks" });
      saveAutoSettings({ lastRun: now });
      await refreshDownloads();
      return true;
    } catch {
      return false;
    }
  });
}

/** A track was played: if the automatic downloads hold it, the next exchange replaces it first. */
export async function markHeard(trackId: number) {
  const server = currentConnection()?.server;
  if (!server || !downloads.sets[AUTO_SET]) return;
  await dl("heard", { server, trackId }).catch(() => {});
}
