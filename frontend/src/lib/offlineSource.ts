// The app offline (ticket "Apps: … herunterladen und offline hören"): while the server is out of
// reach, the pages ask this source instead (source.svelte.ts). It answers the REST API's paths
// from what is downloaded of that server (app/src-tauri/src/local/downloads.rs, catalog), in the
// same shapes, so library, search, album, artist and playlist pages show what can be played
// without a connection, and nothing else. Read only: changes wait for the server. Streams come
// from the downloaded files. Loaded with import() in the app only.

import { ApiError, downloaded, type Params, type Track } from "./api";
import { msg, t } from "./i18n.svelte";
import { nativePlayback } from "./native";
import { keepListened, keepPlay } from "./offlinePlays";
import { AUDIUM } from "./owner";
import type { Source } from "./source.svelte";

type Item = Track & { path: string; added_at?: number; disc_no?: number | null; track_no?: number | null; year?: number | null };
interface CatalogSet {
  kind: string;
  ref: string;
  meta: { name?: string; owner?: string; role?: string; playlistKind?: string } | null;
  tracks: number[];
}
export interface Catalog {
  sets: CatalogSet[];
  tracks: Item[];
  /** Hashes of the covers downloaded, and their folder (`<hash>.jpg`). */
  covers?: string[];
  covers_dir?: string;
  /** The picture of each artist downloaded (artist id -> cover hash; "" when it has none). */
  artist_covers?: Record<string, string>;
  /** How many tracks albums have (album id -> count), as learnt while online (albumTotals.ts). */
  album_totals?: Record<string, number>;
}

let catalog: Catalog = { sets: [], tracks: [] };
let byId = new Map<number, Item>();
let covers = new Set<string>();
let artistCovers: Record<string, string> = {};
/** The albums downloaded as albums: their tracks then, by album id. */
let albumSets = new Map<string, number[]>();
let albumTotals: Record<string, number> = {};

/** The downloads to answer from (again after more came). */
export function useCatalog(c: Catalog) {
  catalog = c;
  byId = new Map(c.tracks.map((t) => [t.id, t]));
  albumSets = new Map(c.sets.filter((s) => s.kind === "album").map((s) => [s.ref, s.tracks]));
  covers = new Set(c.covers ?? []);
  artistCovers = c.artist_covers ?? {};
  albumTotals = c.album_totals ?? {};
  // Downloaded tracks play from their files whichever source is active (api.ts, streamUrl).
  downloaded.file = byId.size ? (id) => (byId.has(id) ? fileUrl(id) : undefined) : null;
  downloaded.rev++;
}

/** Something to answer from at all: without downloads the app stays as it is offline. */
export function hasDownloads(): boolean {
  return catalog.tracks.length > 0;
}

const text = (p: Params | undefined, key: string) => {
  const v = p?.[key];
  return typeof v === "string" && v ? v : undefined;
};
const int = (p: Params | undefined, key: string) => {
  const v = p?.[key];
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const fold = (s: string) => s.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
const matches = (q: string | undefined, ...fields: (string | null | undefined)[]) => !q || fields.some((f) => f && fold(f).includes(fold(q)));

interface Album {
  id: number;
  title: string;
  artist: string;
  artist_id: number;
  year: number | null;
  track_count: number;
  duration_ms: number;
  compilation: boolean;
  added_at: number;
  cover: string | null;
  /** Only some of its tracks are downloaded: how many, and of how many (null: not known). */
  partial?: { have: number; of: number | null };
}

/** An album is whole when all the tracks it has are there: downloaded as an album with each track
 * done, or (its size learnt while online) all of them one by one, with playlists and the like.
 * Of an album whose size is not known, nothing says that the rest is not there. */
function partOf(a: Album): Album["partial"] {
  const set = albumSets.get(String(a.id));
  if (set && set.every((id) => byId.has(id))) return undefined;
  const total = Math.max(set?.length ?? 0, albumTotals[String(a.id)] ?? 0) || null;
  if (total !== null && a.track_count >= total) return undefined;
  return { have: a.track_count, of: total };
}

function albums(): Album[] {
  const out = new Map<number, Album>();
  for (const t of catalog.tracks) {
    const a = out.get(t.album_id) ?? {
      id: t.album_id,
      title: t.album,
      artist: t.artist,
      artist_id: t.artist_id,
      year: t.year ?? null,
      track_count: 0,
      duration_ms: 0,
      compilation: false,
      added_at: t.added_at ?? 0,
      cover: t.cover ?? null,
    };
    a.track_count++;
    a.duration_ms += t.duration_ms;
    out.set(t.album_id, a);
  }
  // An album's artist is the one of its first downloaded track (the track list has no other).
  return [...out.values()].map((a) => {
    const partial = partOf(a);
    return partial ? { ...a, partial } : a;
  });
}

/** The artist's own picture, if it was downloaded (else the pages show the newest album's cover). */
function artistCover(id: number): string | null {
  const hash = artistCovers[String(id)];
  return hash && covers.has(hash) ? hash : null;
}

function artists() {
  const out = new Map<number, { id: number; name: string; album_count: number; track_count: number; cover: string | null; fallback_cover: string | null }>();
  const albumsOf = new Map<number, Set<number>>();
  for (const t of catalog.tracks) {
    const a = out.get(t.artist_id) ?? {
      id: t.artist_id,
      name: t.artist,
      album_count: 0,
      track_count: 0,
      cover: artistCover(t.artist_id),
      fallback_cover: t.cover ?? null,
    };
    a.track_count++;
    out.set(t.artist_id, a);
    albumsOf.set(t.artist_id, (albumsOf.get(t.artist_id) ?? new Set()).add(t.album_id));
  }
  for (const [id, set] of albumsOf) out.get(id)!.album_count = set.size;
  return [...out.values()];
}

function order<T>(list: T[], sort: string | undefined, keys: Record<string, (x: T) => string | number>, desc: boolean): T[] {
  const key = keys[sort ?? ""] ?? Object.values(keys)[0];
  const sorted = [...list].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return typeof x === "number" && typeof y === "number" ? x - y : byText(String(x), String(y));
  });
  return desc ? sorted.reverse() : sorted;
}

function page<T>(list: T[], p: Params | undefined) {
  const offset = int(p, "offset") ?? 0;
  const limit = int(p, "limit") ?? 100;
  return { items: list.slice(offset, offset + limit), next_cursor: null, total: list.length };
}

/** The A–Z bar: where each first letter starts in the list as sorted. */
function letters<T>(list: T[], key: (x: T) => string) {
  const out: { letter: string; offset: number }[] = [];
  list.forEach((x, i) => {
    const c = fold(key(x)).charAt(0).toUpperCase();
    const letter = /[A-Z]/.test(c) ? c : "#";
    if (!out.some((l) => l.letter === letter)) out.push({ letter, offset: i });
  });
  return out;
}

/** As the server and app/src-tauri/src/local/api.rs: an artist's albums are theirs; the albums
 * they "appear on" are others' with a track of theirs. `complete` (the library's albums without a
 * filter, offlineAlbums.ts): only the albums that are there whole. */
function albumList(p: Params | undefined) {
  const q = text(p, "q");
  const own = int(p, "artist_id");
  const guest = int(p, "appears_on");
  const whole = !!int(p, "complete");
  const list = albums().filter(
    (a) =>
      (!whole || !a.partial) &&
      matches(q, a.title, a.artist) &&
      (own === undefined || a.artist_id === own) &&
      (guest === undefined || (a.artist_id !== guest && catalog.tracks.some((t) => t.album_id === a.id && t.artist_id === guest))),
  );
  const desc = text(p, "order") === "desc" || (text(p, "sort") === "added" && text(p, "order") !== "asc");
  return order(list, text(p, "sort"), { title: (a) => a.title, artist: (a) => a.artist, year: (a) => a.year ?? 0, added: (a) => a.added_at }, desc);
}

/** An artist's tracks: theirs, and those on their albums (guests included), as the server. */
function trackList(p: Params | undefined) {
  const q = text(p, "q");
  const artist = int(p, "artist_id");
  const album = int(p, "album_id");
  const theirs =
    artist === undefined
      ? null
      : new Set(
          albums()
            .filter((a) => a.artist_id === artist)
            .map((a) => a.id),
        );
  const list = catalog.tracks.filter(
    (t) =>
      matches(q, t.title, t.artist, t.album) && (!theirs || t.artist_id === artist || theirs.has(t.album_id)) && (album === undefined || t.album_id === album),
  );
  const desc = text(p, "order") === "desc";
  if (text(p, "sort") === "year") {
    // By year, then album, disc and track: an album stays in its order.
    const byYear = [...list].sort(
      (a, b) => (a.year ?? 0) - (b.year ?? 0) || byText(a.album, b.album) || (a.disc_no ?? 0) - (b.disc_no ?? 0) || (a.track_no ?? 0) - (b.track_no ?? 0),
    );
    return desc ? byYear.reverse() : byYear;
  }
  return order(list, text(p, "sort"), { title: (t) => t.title, added: (t) => t.added_at ?? t.id }, desc);
}

const albumTracks = (id: number) =>
  catalog.tracks
    .filter((t) => t.album_id === id)
    .sort((a, b) => (a.disc_no ?? 0) - (b.disc_no ?? 0) || (a.track_no ?? 0) - (b.track_no ?? 0) || byText(a.title, b.title));

const setTracks = (kind: string, ref: string) => {
  const set = catalog.sets.find((s) => s.kind === kind && s.ref === ref);
  return set ? set.tracks.map((id) => byId.get(id)).filter((t): t is Item => !!t) : [];
};

/** Downloaded playlists, and downloaded mixes and auto-playlists as playlists too (their pages
 * need the server; offline they are lists like any other): with a negative id, apart. */
function playlists() {
  return catalog.sets
    .filter((s) => s.kind === "playlist" || s.kind === "auto")
    .map((s) => {
      const tracks = setTracks(s.kind, s.ref);
      return {
        id: s.kind === "auto" ? -Number(s.ref) : Number(s.ref),
        name: s.meta?.name ?? "",
        description: null,
        kind: s.kind === "playlist" ? (s.meta?.playlistKind ?? "manual") : "manual",
        rule: null,
        fill_rule: null,
        // Who it is by (the line under its name): as it was when it was downloaded; mixes are audium's.
        role: s.kind === "playlist" ? (s.meta?.role ?? "viewer") : "viewer",
        owner: { id: 0, username: "", display_name: s.kind === "auto" ? AUDIUM : (s.meta?.owner ?? "") },
        visibility: "private",
        item_count: tracks.length,
        duration_ms: tracks.reduce((n, t) => n + t.duration_ms, 0),
        cover: tracks[0]?.cover ?? null,
        cover_preset: null,
        cover_source: "auto",
        version: 1,
        created_at: 0,
        updated_at: 0,
      };
    });
}

// The pages show the message: in the page's language.
const notFound = () => new ApiError(404, "not_found", t(msg("Das ist nicht heruntergeladen.")));

/** Answers one request from the downloads, as the server would (paths below /api/v1). */
export function answer(method: string, path: string, p: Params | undefined, body?: unknown): unknown {
  const parts = path.replace(/^\/|\/$/g, "").split("/");
  const id = Number(parts[1]);
  // Plays offline are kept and reported later (offlinePlays.ts); other changes wait for the server.
  if (method === "POST" && path === "/history") return { id: keepPlay(body as Parameters<typeof keepPlay>[0]) };
  if (method === "POST" && parts[0] === "history" && parts[2] === "listened") {
    keepListened(Number(parts[1]), Number((body as { listened_ms?: number })?.listened_ms ?? 0));
    return { ok: true };
  }
  if (method !== "GET") throw new ApiError(503, "offline", t(msg("Offline geht das nicht. Versuch es wieder, wenn der Server erreichbar ist.")));
  const route = parts.length === 2 && Number.isFinite(id) ? `${parts[0]}/:id` : parts.join("/");
  switch (route) {
    case "albums":
      return page(albumList(p), p);
    case "albums/letters":
      return letters(albumList(p), (a) => (text(p, "sort") === "artist" ? a.artist : a.title));
    case "albums/:id": {
      const album = albums().find((a) => a.id === id);
      if (!album) throw notFound();
      return { ...album, cover_color: null, tracks: albumTracks(id), discs: [] };
    }
    case "artists": {
      const q = text(p, "q");
      return page(
        order(
          artists().filter((a) => matches(q, a.name)),
          undefined,
          { name: (a) => a.name },
          false,
        ),
        p,
      );
    }
    case "artists/letters":
      return letters(order(artists(), undefined, { name: (a) => a.name }, false), (a) => a.name);
    case "artists/:id": {
      const artist = artists().find((a) => a.id === id);
      if (!artist) throw notFound();
      return artist;
    }
    case "tracks":
      return page(trackList(p), p);
    case "tracks/letters":
      return letters(trackList(p), (t) => t.title);
    case "tracks/ids":
      return trackList(p).map((t) => t.id);
    case "tracks/first": {
      const list = trackList(p);
      // "Shuffle": any of them, not always the first by title.
      return (int(p, "shuffle") ? list[Math.floor(Math.random() * list.length)] : list[0]) ?? null;
    }
    case "tracks/by-ids": {
      const ids = (Array.isArray(p?.ids) ? p.ids : String(p?.ids ?? "").split(",")).map(Number);
      return ids.map((i) => byId.get(i)).filter(Boolean);
    }
    case "tracks/:id":
      if (!byId.has(id)) throw notFound();
      return byId.get(id);
    case "search": {
      const q = text(p, "q");
      if (!q) return { tracks: [], albums: [], artists: [] };
      const limit = int(p, "limit") ?? 24;
      return {
        tracks: trackList({ q }).slice(0, limit),
        albums: albumList({ q }).slice(0, limit),
        artists: artists()
          .filter((a) => matches(q, a.name))
          .slice(0, limit),
      };
    }
    case "playlists":
      return playlists();
    case "playlists/:id": {
      const pl = playlists().find((x) => x.id === id);
      if (!pl) throw notFound();
      return pl;
    }
    case "favorites/track/ids":
      return { type: "track", ids: setTracks("favorites", "tracks").map((t) => t.id) };
    case "favorites/album/ids":
    case "favorites/artist/ids":
      return { type: parts[1], ids: [] };
    case "favorites/track":
      return page(
        setTracks("favorites", "tracks").map((track) => ({ ...track, track })),
        p,
      );
    // What a server would list that the downloads have none of: empty, not an error.
    case "history":
    case "history/recent":
    case "history/albums":
    case "autoplaylists":
    case "radio/suggestions":
    case "devices":
    case "users":
      return [];
  }
  if (parts[0] === "playlists" && parts[2] === "items") {
    const tracks = Number(parts[1]) < 0 ? setTracks("auto", String(-Number(parts[1]))) : setTracks("playlist", parts[1]);
    return {
      ...page(
        tracks.map((track, i) => ({ item_id: i + 1, position: i, added_at: 0, available: true, auto: false, track })),
        p,
      ),
      version: 1,
    };
  }
  if (parts[0] === "favorites") return page([], p);
  throw notFound();
}

const tauri = () => (window as unknown as { __TAURI_INTERNALS__: { convertFileSrc(path: string, protocol?: string): string } }).__TAURI_INTERNALS__;

/** A file of the downloads as a URL (Android's player service reads files itself). */
function asUrl(path: string, forPlayer: boolean): string {
  if (forPlayer && nativePlayback) return "file://" + path.split("/").map(encodeURIComponent).join("/");
  return tauri().convertFileSrc(path, "asset");
}

/** A downloaded cover as a file address for Android's service, if it was downloaded. */
function coverFile(hash: string): string | undefined {
  return covers.has(hash) && catalog.covers_dir ? asUrl(`${catalog.covers_dir}/${hash}.jpg`, true) : undefined;
}

/** A downloaded track's file as a URL to play. */
export function fileUrl(trackId: number): string {
  const t = byId.get(trackId);
  return t ? asUrl(t.path, true) : "";
}

export const offlineSource: Source = {
  kind: "offline",
  // The server's library: its downloaded playlists and favorites shown, but read only (edit), and
  // without what needs it online.
  can: { analysis: false, discover: false, radio: false, users: false, remote: false, admin: false, transcode: false, playlists: true, edit: false },
  // The login and its tokens wait for the server as before, not answered from the downloads.
  passes: (path) => path.startsWith("/auth/"),
  async handle(method, path, params, body) {
    return answer(method, path, params, body);
  },
  coverFile,
  mediaUrl(path) {
    const stream = path.match(/^\/tracks\/(\d+)\/stream$/);
    if (stream) return fileUrl(Number(stream[1]));
    // A downloaded cover from its file (one size, 600 px); others the server's address, which the
    // web view may still have cached.
    const cover = path.match(/^\/covers\/([0-9a-f]+)\//);
    if (cover && covers.has(cover[1]) && catalog.covers_dir) return asUrl(`${catalog.covers_dir}/${cover[1]}.jpg`, false);
    return undefined;
  },
};
