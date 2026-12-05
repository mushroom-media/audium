// The last answers of the pages' requests, so a page opened while the server is out of reach shows
// what it showed before instead of nothing (api.ts uses it only then; with a server, every request
// goes to it). In memory for everything, and the pages' main requests also in localStorage, so the
// app opens with them after a restart without network. Per server address.
//
// Built to be reused when the apps play local music without a server: it knows nothing about
// audium's pages beyond which paths are worth keeping.

const MEMORY_MAX = 300;
const STORED_MAX = 80;
const STORED_ENTRY_MAX = 200_000; // characters: a big playlist page is not kept across restarts
const STORE_KEY = "audium.cache";

// What a restart without network should still show: start page, library lists, album, artist,
// playlist, auto-playlist, discover.
const KEPT = [
  /^\/(history\/recent|radio\/suggestions|discover\/rediscover)$/,
  /^\/(albums|artists|tracks)$/,
  /^\/(albums|artists|playlists|autoplaylists)\/\d+$/,
  /^\/(playlists|autoplaylists)\/\d+\/items$/,
  /^\/(playlists|autoplaylists)$/,
  /^\/discover\b/,
  /^\/auth\/me(\/settings)?$/,
];

const memory = new Map<string, unknown>();
let stored: Record<string, unknown> | null = null;
let scope = "";
let generation = 0;

/** Changes on clearCache: an answer to a request started before it is not kept. */
export function cacheGeneration(): number {
  return generation;
}

/** The server the answers belong to (an app can switch servers). */
export function setCacheScope(server: string) {
  if (server === scope) return;
  scope = server;
  memory.clear();
  stored = null;
}

function storeKey() {
  return `${STORE_KEY}:${scope}`;
}

function loadStored(): Record<string, unknown> {
  if (stored) return stored;
  try {
    stored = JSON.parse(localStorage.getItem(storeKey()) ?? "{}") ?? {};
  } catch {
    stored = {};
  }
  return stored!;
}

function keep(path: string): boolean {
  return KEPT.some((re) => re.test(path));
}

export function cacheKey(path: string, query: string): string {
  return path + query;
}

export function remember(path: string, query: string, value: unknown, era = generation) {
  if (era !== generation) return; // the user logged out while it was on its way
  const key = cacheKey(path, query);
  memory.delete(key);
  memory.set(key, value);
  while (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value!);
  if (!keep(path)) return;
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    return;
  }
  if (text.length > STORED_ENTRY_MAX) return;
  const all = loadStored();
  delete all[key];
  all[key] = value;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - STORED_MAX))) delete all[k];
  persist(all);
}

let persistTimer: ReturnType<typeof setTimeout> | undefined;
function persist(all: Record<string, unknown>) {
  // Not on every answer: scrolling a list would write localStorage many times a second.
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      localStorage.setItem(storeKey(), JSON.stringify(all));
    } catch {
      // full or private mode: drop the older half and try once more
      const keys = Object.keys(all);
      for (const k of keys.slice(0, keys.length >> 1)) delete all[k];
      try {
        localStorage.setItem(storeKey(), JSON.stringify(all));
      } catch {
        /* nothing kept across restarts then */
      }
    }
  }, 1000);
}

/** The last answer for this request, or undefined. Callers must not change it. */
export function recall<T>(path: string, query: string): T | undefined {
  const key = cacheKey(path, query);
  if (memory.has(key)) return memory.get(key) as T;
  return loadStored()[key] as T | undefined;
}

/** On logout: nothing of this user stays on the device. */
export function clearCache() {
  generation++;
  memory.clear();
  stored = {};
  clearTimeout(persistTimer);
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(STORE_KEY)) localStorage.removeItem(k);
  } catch {
    /* private mode */
  }
}
