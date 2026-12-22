// Quality gate for a large mixed library (ticket "gemeinsame Bibliothek", docs/quality.md): 100,000
// tracks on the server and 50,000 on the device, as one list. What counts are requests, which are the
// same on every machine (a time is not): how many the server and the device are asked for the
// first page, a page far down and the next one. A limit is never raised to get a change through:
// if the merge gets cheaper, the limit is lowered.
import { describe, expect, it } from "vitest";
import { createMixedSource } from "./mixedSource";
import { DEVICE_BASE } from "./trackRef";

const SERVER_TRACKS = 100_000;
const DEVICE_TRACKS = 50_000;
const pad = (n: number) => String(n).padStart(7, "0");

/** A library whose i-th track (in title order) is `t<2i + parity>`: the two libraries alternate. */
function fake(count: number, parity: number) {
  const calls: string[] = [];
  const row = (i: number) => ({
    id: i + 1,
    title: `t${pad(2 * i + parity)}`,
    artist: "A",
    artist_id: 1,
    artists: [{ id: 1, name: "A" }],
    album: "B",
    album_id: 1,
    track_no: 1,
    disc_no: 1,
    year: 2000,
    duration_ms: 1000,
    codec: "mp3",
    bitrate: null,
    cover: null,
    added_at: i,
    path: `/m/${i}.mp3`,
  });
  const handle = async (method: string, path: string, p: Record<string, unknown> = {}): Promise<never> => {
    calls.push(`${method} ${path}`);
    if (path === "/tracks") {
      const offset = Number(p.offset ?? 0);
      const limit = Number(p.limit ?? 100);
      const items = [];
      for (let i = offset; i < Math.min(count, offset + limit); i++) items.push(row(i));
      return { items, next_cursor: null, total: count } as never;
    }
    if (path === "/albums" || path === "/artists") return { items: [], next_cursor: null, total: 0 } as never;
    return [] as never;
  };
  return { handle, calls };
}

function measure(offset: number) {
  const server = fake(SERVER_TRACKS, 0);
  const device = fake(DEVICE_TRACKS, 1);
  const source = createMixedSource({
    server: (m, p, q) => server.handle(m, p, q as Record<string, unknown>),
    device: (m, p, q) => device.handle(m, p, q as Record<string, unknown>),
    deviceOnly: () => false,
    deviceMedia: (p) => p,
    deviceCoverFile: (h) => h,
  });
  const get = (params: Record<string, unknown>) =>
    source.handle!("GET", "/tracks", params as never, undefined) as Promise<{ items: { title: string; id: number }[]; total: number }>;
  return { server, device, get, offset };
}

const tracksCalls = (calls: string[]) => calls.filter((c) => c === "GET /tracks").length;

describe("quality gate: a large mixed library", () => {
  it("is as long as both and in order, from the first page to far down", async () => {
    const { get } = measure(0);
    const first = await get({ limit: 100, offset: 0 });
    expect(first.total).toBe(SERVER_TRACKS + DEVICE_TRACKS);
    expect(first.items.map((t) => t.title).slice(0, 4)).toEqual(["t0000000", "t0000001", "t0000002", "t0000003"]);
    const far = await get({ limit: 100, offset: 120_000 });
    expect(far.items).toHaveLength(100);
    // The first 100,000 places hold all 50,000 device tracks and 50,000 of the server's (they
    // alternate); then only the server's are left, from its 70,000th track (title 2 * 70,000).
    expect(far.items[0].title).toBe(`t${pad(140_000)}`);
    expect(far.items.every((t) => t.id < DEVICE_BASE)).toBe(true);
    const sorted = far.items.map((t) => t.title);
    expect([...sorted].sort()).toEqual(sorted);
  });

  it("asks the device for its library once and the server for few pages", async () => {
    const m = measure(0);
    await m.get({ limit: 100, offset: 0 });
    const afterFirst = { server: tracksCalls(m.server.calls), device: tracksCalls(m.device.calls) };
    await m.get({ limit: 100, offset: 120_000 });
    await m.get({ limit: 100, offset: 120_100 });
    const total = { server: tracksCalls(m.server.calls), device: tracksCalls(m.device.calls) };
    // The whole device list is read in pages of 500 once (101 requests, measured) and then kept in memory.
    expect(afterFirst.device).toBeLessThanOrEqual(101);
    expect(total.device).toBe(afterFirst.device);
    // The server is asked only for a window around where the page lies: a few requests each.
    expect(afterFirst.server).toBeLessThanOrEqual(2);
    expect(total.server - afterFirst.server).toBeLessThanOrEqual(4);
  });
});
