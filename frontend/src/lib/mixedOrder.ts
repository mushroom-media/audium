// The order of the mixed library: a list of the server and a list of the device, one in the order
// the server sorts. Both lists are cut into pages by position (virtual scrolling asks for
// "100 items from 40,000"), so the position in the mixed list has to be found without loading all
// of the server's items.
//
// The device's list is small and kept in memory, sorted like the server sorts (the same keys, see
// `serverKey`). The server's list is only asked for the part around the position: the position in
// the mixed list of a server item is its own index plus the device items sorting before it, which
// the sorted device list answers by itself. A guess where the position lies (in proportion) is
// corrected by what the answer shows, usually in one or two requests.

/** As the server's `norm` (util.py): accents and case gone, white space collapsed. Its sort keys
 * (title_sort, name_sort) are this, for names without the leading article. */
export function sortKey(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

/** The articles the server ignores in the names of artists (its default; `ignored_articles`). */
const ARTICLES = ["the", "el", "la", "los", "las", "le", "les", "os", "as", "o", "a"];

/** `sort_key` of the server: "The Beatles" sorts as "beatles". */
export function nameKey(s: string): string {
  const n = sortKey(s);
  for (const a of ARTICLES) if (n.startsWith(a + " ") && n.length > a.length + 1) return n.slice(a.length + 1);
  return n;
}

type Key = (string | number)[];
export type Order<T> = (item: T) => Key;

/** Compares two items in the server's order: the key, then the id (server before device on a tie,
 * as the device's ids are the larger ones). `desc` turns everything round, ties too. */
export function comparator<T extends { id: number }>(key: Order<T>, desc: boolean): (a: T, b: T) => number {
  return (a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] === kb[i]) continue;
      const c = ka[i] < kb[i] ? -1 : 1;
      return desc ? -c : c;
    }
    const c = a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    return desc ? -c : c;
  };
}

/** How many of the sorted `list` come before `item` (binary search). */
export function countBefore<T>(list: readonly T[], item: T, cmp: (a: T, b: T) => number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cmp(list[mid], item) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface MixedPage<T> {
  items: T[];
  total: number;
  /** Requests to the server this page took. */
  requests: number;
}

/** Margin around the guessed part of the server's list: a wrong guess within it costs nothing. */
const MARGIN = 40;
/** How often a wrong guess is corrected before the page is made of what there is. */
const ROUNDS = 6;

/**
 * Items [offset, offset + limit) of the server's list and the device's list put together.
 *
 * `fetchServer(from, count)`: items of the server's list from the index `from`.
 * `serverTotal`: how many the server's list has. `device`: sorted in the same order (`cmp`).
 */
export async function mixedPage<T extends { id: number }>(
  fetchServer: (from: number, count: number) => Promise<T[]>,
  serverTotal: number,
  device: readonly T[],
  cmp: (a: T, b: T) => number,
  offset: number,
  limit: number,
): Promise<MixedPage<T>> {
  const total = serverTotal + device.length;
  offset = Math.max(0, Math.min(offset, total));
  const end = Math.min(total, offset + limit);
  if (offset >= end) return { items: [], total, requests: 0 };
  // Only the device's: no request.
  if (serverTotal === 0) return { items: device.slice(offset, end), total, requests: 0 };
  // Only the server's.
  if (device.length === 0) {
    const items = await fetchServer(offset, end - offset);
    return { items, total, requests: 1 };
  }
  let requests = 0;
  // Server items before the page: in proportion to the lists' sizes, to begin with.
  let guess = Math.round((offset * serverTotal) / total);
  const tried = new Set<number>();
  let last: { from: number; win: T[] } | null = null;
  for (let round = 0; round < ROUNDS; round++) {
    guess = Math.max(0, Math.min(serverTotal, guess));
    const from = Math.max(0, guess - MARGIN);
    const to = Math.min(serverTotal, guess + (end - offset) + MARGIN);
    const win = await fetchServer(from, to - from);
    requests++;
    last = { from, win };
    if (!win.length) break;
    // Position in the mixed list of the window's first and last server item.
    const firstRank = from + countBefore(device, win[0], cmp);
    const lastRank = to - 1 + countBefore(device, win[win.length - 1], cmp);
    const tooLate = from > 0 && firstRank > offset; // items of the page lie before the window
    const tooSoon = to < serverTotal && lastRank < end - 1; // the page goes on behind the window
    if (!tooLate && !tooSoon) return { items: cut(win, from, device, cmp, offset, end), total, requests };
    // The shortfall in positions is about the shift in server items.
    const shift = tooLate ? Math.min(-1, offset - firstRank) : end - 1 - lastRank;
    guess += shift;
    if (tried.has(guess)) break;
    tried.add(guess);
  }
  // No window fits (a changing list): what the last one shows.
  return { items: last ? cut(last.win, last.from, device, cmp, offset, end) : [], total, requests };
}

/** The positions [offset, end) from the window of server items starting at `from` and the device
 * items among them. The caller has seen that the window reaches over the page. */
function cut<T extends { id: number }>(win: T[], from: number, device: readonly T[], cmp: (a: T, b: T) => number, offset: number, end: number): T[] {
  if (!win.length) return [];
  // Device items before the window's first server item: not in the page, unless the window starts the list.
  let d = from === 0 ? 0 : countBefore(device, win[0], cmp);
  let rank = from === 0 ? 0 : from + d;
  const out: T[] = [];
  const push = (item: T) => {
    if (rank >= offset && rank < end) out.push(item);
    rank++;
  };
  for (const item of win) {
    while (d < device.length && cmp(device[d], item) < 0) push(device[d++]);
    push(item);
    if (rank >= end) return out;
  }
  while (d < device.length && rank < end) push(device[d++]);
  return out;
}
