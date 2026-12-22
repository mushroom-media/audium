// Which source a thing comes from, and its id there (ticket "gemeinsame Bibliothek"). Both
// libraries count their ids from 1, so in the mixed library (mixedSource.ts) an id of the device is
// shifted by DEVICE_BASE: still a plain number, as the queue, the playlists, favorites and the
// history of the pages keep them, and unique over both sources. A pair "server:123" / "device:45"
// is the same thing as text (logs, tests, the keys of a saved state).

export type Origin = "server" | "device";

/** Far above any id of a server (a SQLite row id), below Number.MAX_SAFE_INTEGER (2^53). */
export const DEVICE_BASE = 2 ** 40;

/** The id in the mixed library of something the device's own library calls `raw`. */
export const deviceId = (raw: number): number => raw + DEVICE_BASE;

export const originOf = (id: number): Origin => (id >= DEVICE_BASE ? "device" : "server");

export const onDevice = (id: number): boolean => id >= DEVICE_BASE;

/** The id in the library it comes from. */
export const rawId = (id: number): number => (id >= DEVICE_BASE ? id - DEVICE_BASE : id);

/** "server:123" or "device:45". */
export const sourceRef = (id: number): string => `${originOf(id)}:${rawId(id)}`;

/** The id of a text from sourceRef; null for anything else. */
export function parseSourceRef(ref: string): number | null {
  const m = /^(server|device):(\d{1,15})$/.exec(ref);
  if (!m) return null;
  const raw = Number(m[2]);
  return m[1] === "device" ? deviceId(raw) : raw;
}

/** Makes the ids of an answer of the device's library the mixed library's: every `id` of a
 * thing of the library and the ids that point at one (`album_id`, `artist_id`), as the shapes of
 * the REST API have them. Marks tracks as the device's own (`origin`), for the small badge. */
const ID_KEYS = ["id", "album_id", "artist_id"];
const NESTED = ["items", "tracks", "albums", "artists", "track", "album", "artist", "discs"];

export function fromDevice<T>(value: T, depth = 0): T {
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => fromDevice(v, depth + 1)) as T;
  const o = { ...(value as Record<string, unknown>) };
  for (const key of ID_KEYS) if (typeof o[key] === "number") o[key] = deviceId(o[key] as number);
  if (typeof o.duration_ms === "number" && "title" in o && "album_id" in o) o.origin = "device";
  for (const key of NESTED) if (key in o) o[key] = fromDevice(o[key], depth + 1);
  return o as T;
}

/** The other way: ids in the mixed library's numbers in a request body or parameters, back to the
 * device's own (what its library knows). */
export function toDeviceParams<T extends Record<string, unknown>>(params: T | undefined): T | undefined {
  if (!params) return params;
  const out: Record<string, unknown> = { ...params };
  for (const key of ["artist_id", "album_id", "appears_on"]) if (typeof out[key] === "number") out[key] = rawId(out[key] as number);
  if (Array.isArray(out.ids)) out.ids = (out.ids as number[]).map(rawId);
  return out as T;
}
