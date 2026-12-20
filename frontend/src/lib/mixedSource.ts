// The server's library and the device's own music as one (ticket "gemeinsame Bibliothek"): the
// library, albums, artists, tracks and search show both, a playlist of the server may hold tracks
// that lie on this device only, and nothing of the device goes to the server but a place in a
// playlist and an opaque reference (placeholder.ts).
//
// It is a source like the others (source.svelte.ts): the pages ask for the REST API's paths, this
// answers the ones where both libraries matter and passes the rest to the server. Every id of the
// device is shifted (trackRef.ts), so the queue, playlists, favorites and history keep working
// with plain numbers that mean one thing.
//
// What the device is asked is asked of the device alone (its library answers locally); what the
// server is asked never contains a tag of the device.

import type { Params } from "./api";
import { ApiError } from "./api";
import { msg } from "./i18n.svelte";
import { loadServerIndex, twinAlbums, twinArtists, type ServerIndex } from "./mixedDuplicates";
import { comparator, mixedPage, nameKey, sortKey, type Order } from "./mixedOrder";
import { refOf, resolveRef } from "./placeholder";
import { ALL, type Source } from "./source.svelte";
import { DEVICE_BASE, deviceId, fromDevice, onDevice, rawId, toDeviceParams } from "./trackRef";

type Call = <T>(method: string, path: string, params?: Params, body?: unknown, signal?: AbortSignal) => Promise<T>;

export interface MixedDeps {
  /** The server over HTTP. */
  server: Call;
  /** The device's own library, in the shapes of the REST API. */
  device: Call;
  /** The filter "this device only": the device's items, all of them, and nothing of the server. */
  deviceOnly: () => boolean;
  /** The URL of a track's file or a cover on the device (localSource.mediaUrl). */
  deviceMedia: (path: string) => string | undefined;
  /** The clock (for the short-lived caches). */
  now?: () => number;
  /** A cover of the device as a file the Android service can read (localSource.coverFile). */
  deviceCoverFile?: (hash: string) => string | undefined;
  /** Tracks of the device went into a playlist of the server as placeholders (to tell the user once). */
  onPlaceholders?: (playlist: number, tracks: number[]) => void;
}

type Kind = "tracks" | "albums" | "artists";

interface Page<T> {
  items: T[];
  next_cursor: string | null;
  total: number | null;
}

interface Row {
  id: number;
  [key: string]: unknown;
}

const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The sort keys of each list, as the server sorts (services/library.py): the same keys, so the
 * device's items fall where the server's own would. */
const KEYS: Record<Kind, Record<string, { key: Order<Row>; desc: boolean }>> = {
  tracks: {
    title: { key: (r) => [sortKey(str(r.title))], desc: false },
    added: { key: (r) => [num(r.added_at)], desc: true },
    year: { key: (r) => [num(r.year)], desc: true },
  },
  albums: {
    title: { key: (r) => [sortKey(str(r.title))], desc: false },
    artist: { key: (r) => [nameKey(str(r.artist)), num(r.year)], desc: false },
    year: { key: (r) => [num(r.year)], desc: true },
    added: { key: (r) => [num(r.added_at)], desc: true },
  },
  artists: { name: { key: (r) => [nameKey(str(r.name))], desc: false } },
};

const SERVER_PAGE = 500;
const TOTAL_TTL_MS = 10_000;
const INDEX_TTL_MS = 10 * 60_000;
const MAX_LISTS = 6;

const text = (p: Params | undefined, key: string) => (typeof p?.[key] === "string" && p[key] ? (p[key] as string) : undefined);
const int = (p: Params | undefined, key: string) => {
  const v = p?.[key];
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** The notice that placeholders are not on other devices is shown by whoever added them (see
 * placeholder.ts); here only the request is split. */
export function splitTrackIds(ids: readonly number[]): { server: number[]; device: number[] } {
  return { server: ids.filter((i) => !onDevice(i)), device: ids.filter(onDevice) };
}

/** The server's results first, but the device's get a place: at least a third of the list when it
 * has them, more where the server has less. */
export function blend<T>(server: T[], device: T[], limit: number): T[] {
  const mine = Math.min(device.length, Math.max(Math.floor(limit / 3), limit - server.length));
  return [...server.slice(0, limit - mine), ...device.slice(0, mine)];
}

export function createMixedSource(deps: MixedDeps): Source & { invalidate(): void } {
  const now = deps.now ?? Date.now;
  let index: { at: number; value: Promise<ServerIndex | null> } | null = null;
  const lists = new Map<string, Promise<Row[]>>();
  const totals = new Map<string, { at: number; total: number }>();
  /** Playlists with their own placeholders resolved, by id and version. */
  const resolved = new Map<string, Promise<Row[]>>();
  /** The covers (by hash) that the device's answers named: their pictures are files of the device. */
  const deviceCovers = new Set<string>();

  function noteCovers(value: unknown, depth = 0) {
    if (depth > 4 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach((v) => noteCovers(v, depth + 1));
    for (const [k, v] of Object.entries(value)) {
      if (k === "cover" && typeof v === "string") deviceCovers.add(v);
      else if (typeof v === "object") noteCovers(v, depth + 1);
    }
  }

  const dev: Call = async (method, path, params, body, signal) => {
    const answer = await deps.device(method, path, params, body, signal);
    noteCovers(answer);
    return answer as never;
  };

  /** All of a list of the device as its library gives it (raw ids), twins and all. */
  const everything = new Map<Kind, Promise<Row[]>>();
  function allOfDevice(kind: Kind): Promise<Row[]> {
    let have = everything.get(kind);
    if (!have) {
      have = (async () => {
        const all: Row[] = [];
        for (let offset = 0; ; offset += SERVER_PAGE) {
          const page = await dev<Page<Row>>("GET", `/${kind}`, { ...(kind === "artists" ? { role: "all" } : {}), offset, limit: SERVER_PAGE });
          all.push(...page.items);
          if (page.items.length < SERVER_PAGE) break;
        }
        return all;
      })();
      everything.set(kind, have);
      have.catch(() => everything.delete(kind));
    }
    return have;
  }

  /** What of the server the device's items are compared with; null when it cannot be read (then
   * nothing is left out, the device's items show as they are). */
  function serverIndex(): Promise<ServerIndex | null> {
    if (!index || now() - index.at > INDEX_TTL_MS) {
      const value = loadServerIndex((path, params) => deps.server<Page<unknown>>("GET", path, params)).catch(() => null);
      index = { at: now(), value };
      void value.then((v) => {
        if (!v && index?.value === value) index = null;
      });
    }
    return index.value;
  }

  /** Every item of one list of the device, with the shifted ids, the twins of the server's left
   * out (unless the filter "this device only" is on), in the server's order. */
  async function deviceList(kind: Kind, p: Params | undefined, sort: string, desc: boolean): Promise<Row[]> {
    const only = deps.deviceOnly();
    const base: Params = { ...p };
    for (const k of ["offset", "limit", "cursor", "sort", "order"]) delete base[k];
    const mapped = await deviceParams(base);
    if (mapped === null) return [];
    const cacheKey = JSON.stringify([kind, mapped, sort, desc, only]);
    let list = lists.get(cacheKey);
    if (!list) {
      list = (async () => {
        const all: Row[] = [];
        for (let offset = 0; ; offset += SERVER_PAGE) {
          const page = await dev<Page<Row>>("GET", `/${kind}`, { ...mapped, offset, limit: SERVER_PAGE });
          all.push(...fromDevice(page.items));
          if (page.items.length < SERVER_PAGE) break;
        }
        const left = only ? all : await withoutTwins(kind, all);
        const { key } = KEYS[kind][sort] ?? Object.values(KEYS[kind])[0];
        return left.sort(comparator<Row>(key, desc));
      })();
      lists.set(cacheKey, list);
      if (lists.size > MAX_LISTS) lists.delete(lists.keys().next().value!);
      list.catch(() => lists.delete(cacheKey));
    }
    return list;
  }

  async function withoutTwins(kind: Kind, rows: Row[]): Promise<Row[]> {
    const idx = await serverIndex();
    if (!idx) return rows;
    if (kind === "albums") {
      const twins = twinAlbums(rows as unknown as { id: number; title: string; artist: string }[], idx);
      return rows.filter((r) => !twins.has(r.id));
    }
    if (kind === "artists") {
      const twins = twinArtists(rows as unknown as { id: number; name: string }[], idx);
      return rows.filter((r) => !twins.has(r.id));
    }
    const twins = await twinAlbumIds(idx);
    return rows.filter((r) => !twins.has(num(r.album_id)));
  }

  /** The albums of the device that the server has too: the tracks in them are the server's. */
  let twinsOfIndex: { idx: ServerIndex; ids: Promise<Set<number>> } | null = null;
  function twinAlbumIds(idx: ServerIndex): Promise<Set<number>> {
    if (twinsOfIndex?.idx !== idx) {
      twinsOfIndex = {
        idx,
        ids: allOfDevice("albums").then((all) => twinAlbums(fromDevice(all) as unknown as { id: number; title: string; artist: string }[], idx)),
      };
    }
    return twinsOfIndex.ids;
  }

  /** The parameters for the device's library: `artist_id` and `appears_on` name an artist of the
   * server or of the device, and the device knows its own ids (for an artist both have: the
   * namesake's). null: the device has nothing for it. */
  async function deviceParams(p: Params): Promise<Params | null> {
    const out: Params = { ...p };
    for (const key of ["artist_id", "appears_on"]) {
      const v = int(p, key);
      if (v === undefined) continue;
      if (v >= DEVICE_BASE) {
        out[key] = rawId(v);
        continue;
      }
      const twin = await deviceTwinOfArtist(v);
      if (twin === null) return null;
      out[key] = twin;
    }
    return out;
  }

  async function deviceTwinOfArtist(serverId: number): Promise<number | null> {
    const idx = await serverIndex();
    const name = idx && [...idx.artists].find(([, id]) => id === serverId)?.[0];
    if (!name) return null;
    const found = (await allOfDevice("artists")).find((a) => nameKey(str(a.name)) === name);
    return found ? num(found.id) : null;
  }

  /** The server's total for a list, kept for a moment (a probe of one item). */
  async function serverTotal(kind: Kind, p: Params): Promise<number> {
    const key = JSON.stringify([kind, p]);
    const have = totals.get(key);
    if (have && now() - have.at < TOTAL_TTL_MS) return have.total;
    const page = await deps.server<Page<Row>>("GET", `/${kind}`, { ...p, offset: 0, limit: 1 });
    totals.set(key, { at: now(), total: page.total ?? page.items.length });
    return page.total ?? page.items.length;
  }

  /** The parameters of a list without the position: what stays the same from page to page. */
  function listQuery(p: Params | undefined, sort?: string, desc?: boolean): Params {
    const query: Params = { ...p };
    if (sort) query.sort = sort;
    if (desc !== undefined) query.order = desc ? "desc" : "asc";
    for (const k of ["offset", "limit", "cursor"]) delete query[k];
    return query;
  }

  async function list(kind: Kind, p: Params | undefined, signal?: AbortSignal): Promise<Page<Row>> {
    const defaults = Object.keys(KEYS[kind])[0];
    const sort = text(p, "sort") && KEYS[kind][text(p, "sort")!] ? text(p, "sort")! : defaults;
    const order = text(p, "order");
    const desc = order ? order === "desc" : KEYS[kind][sort].desc;
    const offset = int(p, "offset") ?? 0;
    const limit = Math.min(int(p, "limit") ?? 100, 1000);
    const only = deps.deviceOnly();
    const device = await deviceList(kind, p, sort, desc);
    // The server part: the list as asked, but for the artist of the device alone (no server twin).
    const query = listQuery(p, sort, desc);
    const serverNone = only || (int(p, "artist_id") ?? 0) >= DEVICE_BASE || (int(p, "appears_on") ?? 0) >= DEVICE_BASE;
    const total = serverNone ? 0 : await serverTotal(kind, query);
    const cmp = comparator<Row>(KEYS[kind][sort].key, desc);
    const page = await mixedPage<Row>(
      async (from, count) => {
        const out: Row[] = [];
        for (let at = 0; at < count; at += SERVER_PAGE) {
          const r = await deps.server<Page<Row>>(
            "GET",
            `/${kind}`,
            { ...query, offset: from + at, limit: Math.min(SERVER_PAGE, count - at) },
            undefined,
            signal,
          );
          out.push(...r.items);
          if (r.total !== null && r.total !== total) totals.set(JSON.stringify([kind, query]), { at: now(), total: r.total });
        }
        return out;
      },
      total,
      device,
      cmp,
      offset,
      limit,
    );
    return { items: page.items, next_cursor: null, total: page.total };
  }

  /** The A-Z index of a list: where each letter starts in the put-together list. Where the
   * first item of a letter lies among the other source's items is found by the letter itself (the
   * smallest text that starts with it), so a jump lands at most a few items early. */
  async function letters(kind: Kind, p: Params | undefined) {
    const sort = kind === "artists" ? "name" : "title";
    const device = await deviceList(kind, p, sort, false);
    const { key } = KEYS[kind][sort];
    const first = (r: Row) => String(key(r)[0] ?? "");
    const server = deps.deviceOnly() ? [] : await deps.server<{ letter: string; offset: number }[]>("GET", `/${kind}/letters`, p);
    const total = server.length ? await serverTotal(kind, listQuery(p)) : 0;
    const letterOf = (k: string) => (/^[a-z]/.test(k) ? k.charAt(0).toUpperCase() : "#");
    const probe = (letter: string) => (letter === "#" ? "" : letter.toLowerCase());
    const deviceBefore = (letter: string) => device.filter((d) => first(d) < probe(letter)).length;
    /** Items of the server before the letter starts: where it starts there, or where the next one does. */
    const serverBefore = (letter: string) => {
      const same = server.find((l) => l.letter === letter);
      if (same) return same.offset;
      const next = server.filter((l) => l.letter !== "#" && l.letter > letter).sort((x, y) => x.offset - y.offset)[0];
      return next ? next.offset : total;
    };
    const out = new Map<string, number>();
    for (const l of server) out.set(l.letter, l.offset + deviceBefore(l.letter));
    device.forEach((d, i) => {
      const letter = letterOf(first(d));
      const rank = i + serverBefore(letter);
      if (!out.has(letter) || rank < out.get(letter)!) out.set(letter, rank);
    });
    return [...out].map(([letter, offset]) => ({ letter, offset })).sort((x, y) => x.offset - y.offset);
  }

  async function search(p: Params | undefined, signal?: AbortSignal) {
    const empty = { tracks: [], albums: [], artists: [] } as Record<string, Row[]>;
    const only = deps.deviceOnly();
    const [server, device] = await Promise.all([
      only ? empty : deps.server<Record<string, Row[]>>("GET", "/search", p, undefined, signal),
      dev<Record<string, Row[]>>("GET", "/search", toDeviceParams(p), undefined, signal).then((r) => fromDevice(r)),
    ]);
    const limit = int(p, "limit") ?? 20;
    const idx = only ? null : await serverIndex();
    const twins = idx ? await twinAlbumIds(idx) : new Set<number>();
    const artistTwins = idx ? twinArtists(fromDevice(await allOfDevice("artists")) as unknown as { id: number; name: string }[], idx) : new Map();
    const out: Record<string, Row[]> = {};
    for (const type of ["tracks", "albums", "artists"]) {
      const mine = (device[type] ?? []).filter((r) =>
        type === "tracks" ? !twins.has(num(r.album_id)) : type === "albums" ? !twins.has(r.id) : !artistTwins.has(r.id),
      );
      out[type] = blend(server[type] ?? [], mine, limit);
    }
    return out;
  }

  /** Items by id, the answers in the order of the ids. */
  async function byIds(p: Params | undefined): Promise<Row[]> {
    const ids = Array.isArray(p?.ids) ? [...(p!.ids as readonly number[])] : [];
    const { server, device } = splitTrackIds(ids);
    const [s, d] = await Promise.all([
      server.length ? deps.server<Row[]>("GET", "/tracks/by-ids", { ids: server }) : [],
      device.length ? dev<Row[]>("GET", "/tracks/by-ids", { ids: device.map(rawId) }).then((r) => fromDevice(r)) : [],
    ]);
    const have = new Map<number, Row>([...s, ...d].map((r) => [r.id, r]));
    return ids.map((id) => have.get(id)).filter((r): r is Row => !!r);
  }

  // --- playlists ---------------------------------------------------------------------------------

  /** The whole playlist of the server with its own placeholders resolved: what this device knows
   * of them is in, the rest is left out (it is on other devices). */
  function playlistItems(id: number, version: number): Promise<Row[]> {
    const key = `${id}:${version}`;
    let have = resolved.get(key);
    if (!have) {
      have = (async () => {
        const items: Row[] = [];
        for (let offset = 0; ; offset += 1000) {
          const page = await deps.server<{ items: Row[]; total: number }>("GET", `/playlists/${id}/items`, { offset, limit: 1000, placeholders: true });
          items.push(...page.items);
          if (offset + 1000 >= page.total) break;
        }
        const wanted = items.filter((i) => i.local_ref).map((i) => resolveRef(str(i.local_ref)));
        const ids = [...new Set(wanted.filter((n): n is number => n !== null))];
        const tracks = new Map<number, Row>();
        for (let i = 0; i < ids.length; i += 200) {
          for (const t of fromDevice(await dev<Row[]>("GET", "/tracks/by-ids", { ids: ids.slice(i, i + 200) }))) tracks.set(t.id, t);
        }
        const out: Row[] = [];
        for (const item of items) {
          if (!item.local_ref) out.push(item);
          else {
            const raw = resolveRef(str(item.local_ref));
            const track = raw === null ? undefined : tracks.get(deviceId(raw));
            // Not here (another device's, or the file is gone): hidden, no gap, no error.
            if (track) out.push({ ...item, track, available: true, local_ref: null });
          }
        }
        return out;
      })();
      resolved.set(key, have);
      if (resolved.size > 20) resolved.delete(resolved.keys().next().value!);
      have.catch(() => resolved.delete(key));
    }
    return have;
  }

  /** A playlist of the server, counted by what this device can show of it: what the server
   * counts, and the placeholders this device resolves. */
  async function counted(pl: Row): Promise<Row> {
    if (!num(pl.own_placeholders)) return pl;
    const mine = (await playlistItems(pl.id, num(pl.version))).filter((i) => i.local_ref === null && (i.track as Row | undefined)?.origin === "device");
    return {
      ...pl,
      item_count: num(pl.item_count) + mine.length,
      duration_ms: num(pl.duration_ms) + mine.reduce((sum, i) => sum + num((i.track as Row).duration_ms), 0),
    };
  }

  async function addTo(pid: number, body: Record<string, unknown>, path: string): Promise<unknown> {
    const { server, device } = splitTrackIds((body.track_ids as number[] | undefined) ?? []);
    if (pid >= DEVICE_BASE) {
      if (server.length) throw new ApiError(409, "mixed", msg("In eine Playlist auf diesem Gerät passen nur Titel von diesem Gerät."));
      return dev("POST", path.replace(String(pid), String(rawId(pid))), undefined, { ...body, track_ids: device.map(rawId) });
    }
    const next: Record<string, unknown> = { ...body, track_ids: server };
    if (device.length) next.local_refs = device.map(refOf);
    resolved.clear();
    const out = await deps.server("POST", path, undefined, next);
    if (device.length) deps.onPlaceholders?.(pid, body.track_ids as number[]);
    return out;
  }

  // --- the source ---------------------------------------------------------------------------------

  const handle: NonNullable<Source["handle"]> = async (method, path, params, body, signal) => {
    const parts = path.split("/").filter(Boolean);
    const [a, b, c] = parts;
    const idOf = (s: string | undefined) => (s && /^\d+$/.test(s) ? Number(s) : undefined);
    const toDevicePath = (id: number) =>
      `/${parts[0]}/${rawId(id)}${parts
        .slice(2)
        .map((s) => `/${s}`)
        .join("")}`;

    if (method === "GET" && (a === "tracks" || a === "albums" || a === "artists") && !b) return list(a, params, signal);
    if (method === "GET" && (a === "tracks" || a === "albums" || a === "artists") && b === "letters") return letters(a, params);
    if (method === "GET" && a === "tracks" && b === "by-ids") return byIds(params);
    if (method === "GET" && a === "tracks" && b === "ids") {
      const s = deps.deviceOnly() ? [] : await deps.server<number[]>("GET", path, params, undefined, signal);
      const d = await deviceList("tracks", params, text(params, "sort") ?? "title", text(params, "order") === "desc");
      return [...s, ...d.map((r) => r.id)];
    }
    if (method === "GET" && a === "tracks" && b === "first") {
      const d = await deviceList("tracks", params, text(params, "sort") ?? "title", text(params, "order") === "desc");
      const s = deps.deviceOnly() ? null : await deps.server<Row | null>("GET", path, params, undefined, signal);
      if (!s) return d[0] ?? null;
      if (params?.shuffle && d.length) {
        const total = await serverTotal("tracks", {});
        return Math.random() * (total + d.length) < d.length ? d[Math.floor(Math.random() * d.length)] : s;
      }
      return s;
    }
    if (method === "GET" && a === "search") return search(params, signal);

    // One thing by its id: the library it is in answers.
    const id = idOf(b);
    if ((a === "tracks" || a === "albums" || a === "artists") && id !== undefined && id >= DEVICE_BASE) {
      return fromDevice(await dev(method, toDevicePath(id), toDeviceParams(params), body, signal));
    }

    // Playlists: the server's, and the device's own ones next to them.
    if (a === "playlists") {
      if (method === "GET" && !b) {
        const [server, device] = await Promise.all([
          deps.server<Row[]>("GET", path, { ...params, placeholders: true }, undefined, signal),
          dev<Row[]>("GET", "/playlists").then((r) => fromDevice(r)),
        ]);
        const own = await Promise.all(server.filter((p) => p.kind !== "subscription").map(counted));
        const subs = server.filter((p) => p.kind === "subscription");
        const mine = [...own, ...device].sort((x, y) => str(x.name).toLowerCase().localeCompare(str(y.name).toLowerCase()));
        return [...mine, ...subs];
      }
      const pid = idOf(b);
      if (pid !== undefined && pid >= DEVICE_BASE) {
        if (method === "POST" && c === "items" && parts.length === 3) return addTo(pid, (body ?? {}) as Record<string, unknown>, path);
        return fromDevice(await dev(method, toDevicePath(pid), toDeviceParams(params), body, signal));
      }
      if (method === "POST" && !b) {
        const { server, device } = splitTrackIds(((body as Record<string, unknown>)?.track_ids as number[] | undefined) ?? []);
        resolved.clear();
        const made = await deps.server<Row>(
          "POST",
          path,
          params,
          { ...(body as object), track_ids: server, ...(device.length ? { local_refs: device.map(refOf) } : {}) },
          signal,
        );
        if (device.length) deps.onPlaceholders?.(num(made.id), (body as Record<string, unknown>).track_ids as number[]);
        return made;
      }
      if (pid !== undefined && method === "POST" && c === "items" && parts.length === 3) return addTo(pid, (body ?? {}) as Record<string, unknown>, path);
      if (pid !== undefined && method === "GET" && !c)
        return counted(await deps.server<Row>("GET", path, { ...params, placeholders: true }, undefined, signal));
      if (pid !== undefined && method === "GET" && c === "items" && parts.length === 3) {
        const pl = await deps.server<Row>("GET", `/playlists/${pid}`, { placeholders: true }, undefined, signal);
        if (!num(pl.own_placeholders)) return deps.server("GET", path, params, undefined, signal);
        const all = await playlistItems(pid, num(pl.version));
        const offset = int(params, "offset") ?? 0;
        const limit = int(params, "limit") ?? 200;
        return { items: all.slice(offset, offset + limit), total: all.length, version: pl.version };
      }
      if (pid !== undefined && method !== "GET") resolved.clear();
      return deps.server(method, path, params, body, signal);
    }

    // Favorites of the device stay on it; the lists show both.
    if (a === "favorites" && b) {
      const raw = idOf(c);
      if ((method === "PUT" || method === "DELETE") && raw !== undefined && raw >= DEVICE_BASE)
        return dev(method, `/favorites/${b}/${rawId(raw)}`, undefined, body, signal);
      if (method === "GET" && c === "ids") {
        const [s, d] = await Promise.all([
          deps.deviceOnly() ? { ids: [] } : deps.server<{ ids: number[] }>("GET", path, params, undefined, signal),
          dev<{ ids: number[] }>("GET", path).then((r) => ({ ids: r.ids.map(deviceId) })),
        ]);
        return { ids: [...s.ids, ...d.ids] };
      }
      if (method === "GET" && !c) {
        const s = deps.deviceOnly() ? { items: [], total: 0, next_cursor: null } : await deps.server<Page<Row>>("GET", path, params, undefined, signal);
        const offset = int(params, "offset") ?? 0;
        const limit = int(params, "limit") ?? 100;
        const mine = fromDevice(await dev<Page<Row>>("GET", path, { ...params, offset: Math.max(0, offset - (s.total ?? 0)), limit }));
        const items = [...s.items, ...mine.items].slice(0, limit);
        return { items, next_cursor: null, total: (s.total ?? 0) + (mine.total ?? 0) };
      }
    }

    // A play of a track of the device is the device's alone (never reported to the server).
    if (method === "POST" && a === "history" && !b) {
      const trackId = num((body as Record<string, unknown> | undefined)?.track_id);
      if (trackId >= DEVICE_BASE) {
        const fixed: Record<string, unknown> = { ...(body as Record<string, unknown>), track_id: rawId(trackId) };
        if (typeof fixed.context === "string") fixed.context = fixed.context.replace(/(\d{10,})/g, (m: string) => String(rawId(Number(m))));
        return dev(method, path, params, fixed, signal);
      }
    }

    return deps.server(method, path, params, body, signal);
  };

  return {
    kind: "server",
    can: ALL,
    handle,
    mediaUrl(path) {
      const stream = /^\/tracks\/(\d+)\/stream$/.exec(path);
      if (stream && onDevice(Number(stream[1]))) return deps.deviceMedia(`/tracks/${rawId(Number(stream[1]))}/stream`) ?? "";
      const cover = /^\/covers\/([0-9a-f]+)\//.exec(path);
      if (cover && deviceCovers.has(cover[1])) return deps.deviceMedia(path) ?? "";
      return undefined; // the server's, as it is
    },
    coverFile: (hash) => (deviceCovers.has(hash) ? deps.deviceCoverFile?.(hash) : undefined),
    invalidate() {
      index = null;
      twinsOfIndex = null;
      lists.clear();
      everything.clear();
      totals.clear();
      resolved.clear();
    },
  };
}
