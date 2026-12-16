// The current user's own data: playlists they can see, favorites, and live updates (SSE).

import { currentConnection, del, eventsUrl, get, post, put, refreshMediaToken, type Playlist, type Rule, type Subscription, type Track } from "./api";
import { deviceParams, unwireDevices, wireDevices } from "./devices.svelte";
import { onRole, ready } from "./tabs.svelte";
import { can } from "./source.svelte";
import { ui } from "./ui.svelte";

export const mine = $state({
  playlists: [] as Playlist[],
  /** Saved auto-playlists and mixes (they follow audium's playlist, see services/subscriptions.py). */
  subscriptions: [] as Subscription[],
  /** The playlists came from the server at least once; until then the start page shows placeholders. */
  playlistsLoaded: false,
  favoriteTracks: new Set<number>(),
  /** The favorites came from the server: an empty set then means "none", not "not known yet"
   * (offline, at the start), which the favorites' downloads must not take as "delete all". */
  favoritesLoaded: false,
  favoriteAlbums: new Set<number>(),
  /** Latest version the server announced per playlist id; pages reload when it is newer. */
  changed: {} as Record<number, number>,
  /** Bumped when the server asks for a full resync (missed too many events). */
  resync: 0,
  connected: false,
});

/** Filled by audium (smart playlist, Rewind): no tracks are added, removed or moved by hand. */
export const hasFixedTracks = (p: { kind: string }) => p.kind === "smart" || p.kind === "rewind";

/** The playlists tracks can be added to (smart ones are listed too; the server says why not). */
export const editable = () => mine.playlists.filter((p) => p.role !== "viewer" && p.kind !== "rewind");

export async function loadPlaylists() {
  try {
    // The saved auto-playlists come with the same request (no extra one on every page).
    const all = await get<(Playlist | Subscription)[]>("/playlists", { include: "subscriptions" });
    mine.playlists = all.filter((p): p is Playlist => p.kind !== "subscription");
    mine.subscriptions = all.filter((p): p is Subscription => p.kind === "subscription");
  } finally {
    // Also on failure: then no placeholders that never fill.
    mine.playlistsLoaded = true;
  }
}

/** Logged out: the next user must not see these playlists, and their start page waits for its own. */
export function forgetPlaylists() {
  userEpoch++;
  mine.playlists = [];
  mine.subscriptions = [];
  mine.playlistsLoaded = false;
  mine.favoritesLoaded = false;
}

export type FavoriteKind = "track" | "album";
const FAVORITE_SET = { track: "favoriteTracks", album: "favoriteAlbums" } as const;

export async function loadFavorites() {
  const [t, a] = await Promise.all([get<{ ids: number[] }>("/favorites/track/ids"), get<{ ids: number[] }>("/favorites/album/ids")]);
  mine.favoriteTracks = new Set(t.ids);
  mine.favoriteAlbums = new Set(a.ids);
  mine.favoritesLoaded = true;
}

export function isFavorite(trackId: number): boolean {
  return mine.favoriteTracks.has(trackId);
}

export const toggleFavorite = (track: Track) => toggleFavoriteOf("track", track.id);

export async function toggleFavoriteOf(kind: FavoriteKind, id: number) {
  const key = FAVORITE_SET[kind];
  const on = !mine[key].has(id);
  // Optimistic: the heart flips at once, and flips back if the server says no.
  const next = new Set(mine[key]);
  if (on) next.add(id);
  else next.delete(id);
  mine[key] = next;
  try {
    if (on) await put(`/favorites/${kind}/${id}`);
    else await del(`/favorites/${kind}/${id}`);
  } catch (e) {
    await loadFavorites();
    throw e;
  }
}

/** `fillRule`: the filters that picked `trackIds` ("fill automatically"), kept to fill it anew. */
export async function createPlaylist(name: string, trackIds: number[] = [], fillRule?: Rule): Promise<Playlist> {
  const pl = await post<Playlist>("/playlists", { name, track_ids: trackIds, fill_rule: fillRule ?? null });
  await loadPlaylists();
  return pl;
}

export const isSubscribed = (key: string) => mine.subscriptions.some((s) => s.key === key);

/** Saves an auto-playlist or mix: a subscription, not a copy. */
export async function subscribe(autoId: number) {
  await put(`/autoplaylists/${autoId}/subscription`);
  await loadPlaylists();
}

export async function unsubscribe(key: string) {
  await del(`/autoplaylists/subscriptions/${encodeURIComponent(key)}`);
  await loadPlaylists();
}

export async function addToPlaylist(playlistId: number, trackIds: number[]) {
  await post(`/playlists/${playlistId}/items`, { track_ids: trackIds });
}

// --- live updates ----------------------------------------------------------------------------

let source: EventSource | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleReload() {
  // Several events in a burst (e.g. adding an album) cause one reload.
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => loadPlaylists().catch(() => {}), 300);
}

let wanted = false;

// Nothing from the server for this long (it says "ping" every 15 s): the connection stopped without
// an error, as after a long time in the background or a change of network. Older servers never ping.
const SILENT_MS = 50_000;
const WATCH_MS = 20_000;
const MIN_RESTART_MS = 30_000;
const RETRY_MS = 5000;
const MAX_RETRY_MS = 60_000;
let heard = 0;
let pinged = false;
let opened = 0;
let watchdog: ReturnType<typeof setInterval> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** Every event the server sends: each one says the connection is alive, not only "ping", which
 * the server leaves out while there is other traffic. */
const EVENTS = ["open", "ping", "playlist", "resync", "device", "device-queue", "device-gone", "command"];

/** A new connection does not get what the old one missed: the playlists and open pages load anew. */
function catchUp() {
  mine.resync++;
  scheduleReload();
}

/** A new connection for one that no longer works. */
function restartEvents() {
  if (!source || Date.now() - opened < MIN_RESTART_MS) return;
  source.close();
  source = null;
  open();
  catchUp();
}

/** Closed for good (e.g. the media token of an app expired): start over with a fresh URL. Tries
 * until it works: in the background the network is often away at just this moment, and without a
 * connection the other devices no longer see this one. */
function reconnectLater(delay = RETRY_MS) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (!wanted || source) return;
    refreshMediaToken().then(
      () => {
        connectEvents();
        catchUp();
      },
      () => reconnectLater(Math.min(delay * 2, MAX_RETRY_MS)),
    );
  }, delay);
}

export function connectEvents() {
  // Live updates and the remote control come from a server; the device's own music has none.
  if (!can("remote")) return;
  wanted = true;
  if (source) return;
  // First settle whether this tab leads: only the leading tab is the device (tabs.svelte.ts).
  ready.then(() => wanted && !source && open());
}

// The player moved into this tab or out of it: connect again, as the device or not.
onRole((role, was) => {
  if (!source || role === "pending" || was === "pending") return;
  source.close();
  source = null;
  open();
  scheduleReload(); // nothing is missed in between
});

function open() {
  // EventSource reconnects by itself and sends Last-Event-ID; the server replays what we missed.
  // In the leading tab it also makes this browser a device of the remote control (devices.svelte.ts).
  source = new EventSource(eventsUrl(deviceParams()));
  opened = heard = Date.now();
  wireDevices(source, restartEvents);
  source.addEventListener("open", () => (mine.connected = true));
  source.addEventListener("ping", () => (pinged = true));
  for (const type of EVENTS) source.addEventListener(type, () => (heard = Date.now()));
  clearInterval(watchdog);
  watchdog = setInterval(() => {
    if (pinged && mine.connected && Date.now() - heard > SILENT_MS) restartEvents();
  }, WATCH_MS);
  source.addEventListener("error", () => {
    mine.connected = false;
    // Closed for good (e.g. the media token of an app expired): start over with a fresh URL.
    if (source?.readyState === EventSource.CLOSED && currentConnection()?.token) {
      source = null;
      reconnectLater();
    }
  });
  source.addEventListener("playlist", (e) => {
    const data = JSON.parse((e as MessageEvent).data) as { playlist_id: number; type: string; version: number };
    mine.changed = { ...mine.changed, [data.playlist_id]: Math.max(mine.changed[data.playlist_id] ?? 0, data.version) };
    scheduleReload();
  });
  source.addEventListener("resync", () => {
    mine.resync++;
    scheduleReload();
  });
}

export function disconnectEvents() {
  wanted = false;
  pinged = false; // the next server may be an older one that never pings
  clearInterval(watchdog);
  clearTimeout(retryTimer);
  unwireDevices();
  source?.close();
  source = null;
  mine.connected = false;
}

/** Counts the logouts: a load that was waiting to try again then drops out. */
let userEpoch = 0;

/** Pauses (ms) before each new try of the first load. */
const RETRY_AFTER_MS = [1000, 3000, 10_000];

/** One failed request right after the login (the server busy, a gap in the network) must not leave
 * the playlists empty for the whole session: the context menu would say "no playlists yet" and the
 * share dialog would not open. So it tries again a few times, as long as the same user is there. */
async function withRetries(load: () => Promise<void>) {
  const epoch = userEpoch;
  for (let attempt = 0; ; attempt++) {
    try {
      return await load();
    } catch (e) {
      if (epoch !== userEpoch || attempt >= RETRY_AFTER_MS.length) throw e;
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS[attempt]));
      if (epoch !== userEpoch) return;
    }
  }
}

export async function loadMine() {
  await Promise.all([withRetries(loadPlaylists), withRetries(loadFavorites)]);
  connectEvents();
}

/** "New playlist" from anywhere (sidebar on desktop, start page on phones): the dialog with the
 * name and "fill automatically" (NewPlaylist.svelte, shown by Overlays). */
export function newPlaylistFlow(): Promise<Playlist | null> {
  return new Promise((resolve) => {
    ui.newPlaylist = { resolve };
  });
}
