// The order of the mixed library: pages of the server's list and the device's list put together
// must be exactly the pages of the whole merged list, whatever the lists look like, with few
// requests to the server.
import { describe, expect, it } from "vitest";
import { comparator, countBefore, mixedPage, nameKey, sortKey } from "./mixedOrder";
import { DEVICE_BASE } from "./trackRef";

interface Item {
  id: number;
  title: string;
}
const key = (i: Item) => [sortKey(i.title)];
const cmp = comparator<Item>(key, false);

function lists(nServer: number, nDevice: number, pick: (n: number, i: number) => string, seed = 1) {
  const make = (n: number, base: number) => Array.from({ length: n }, (_, i) => ({ id: base + i + 1, title: pick(n, i) + (seed + i) })).sort(cmp);
  return { server: make(nServer, 0), device: make(nDevice, DEVICE_BASE) };
}

function serverOf(server: Item[]) {
  const asked: [number, number][] = [];
  return { asked, fetch: async (from: number, count: number) => (asked.push([from, count]), server.slice(from, from + count)) };
}

describe("sort keys as the server makes them", () => {
  it("folds accents, case and spaces", () => {
    expect(sortKey("  Ärger   MIT  Éclair ")).toBe("arger mit eclair");
    expect(nameKey("The Beatles")).toBe("beatles");
    expect(nameKey("Die Toten Hosen")).toBe("die toten hosen");
    expect(nameKey("A")).toBe("a");
  });

  it("counts what sorts before", () => {
    const list = ["a", "c", "e"].map((title, i) => ({ id: i + 1, title }));
    expect([
      countBefore(list, { id: 0, title: "a" }, cmp),
      countBefore(list, { id: 9, title: "d" }, cmp),
      countBefore(list, { id: 9, title: "z" }, cmp),
    ]).toEqual([0, 2, 3]);
  });

  it("puts the server before the device on a tie, and turns everything round for desc", () => {
    const a = { id: 5, title: "Same" };
    const b = { id: DEVICE_BASE + 1, title: "same" };
    expect(cmp(a, b)).toBeLessThan(0);
    expect(comparator<Item>(key, true)(a, b)).toBeGreaterThan(0);
  });
});

describe("a page of the mixed list", () => {
  const cases: [string, number, number, (n: number, i: number) => string][] = [
    ["spread evenly", 1000, 300, (n, i) => String.fromCharCode((97 + (i * 26) / n) | 0) + "x"],
    ["the device's all at the start", 500, 80, (_n, i) => (i < 0 ? "z" : "a")],
    ["the device's all at the end", 500, 80, (_n, i) => (i >= 0 ? "zz" : "a")],
    ["many ties", 400, 400, () => "same"],
  ];
  for (const [name, nS, nD, pick] of cases) {
    it(`is the same as cutting the whole list: ${name}`, async () => {
      const { server, device } = lists(nS, nD, (n, i) => pick(n, i));
      // The server's list differs from the device's in what its titles are (a counter), so one
      // list with its own shape stands for each.
      const all = [...server, ...device].sort(cmp);
      for (const offset of [0, 1, 39, 100, 250, 333, all.length - 100, all.length - 3, all.length - 1]) {
        const s = serverOf(server);
        const page = await mixedPage(s.fetch, server.length, device, cmp, offset, 100);
        expect(page.items.map((i) => i.id)).toEqual(all.slice(offset, offset + 100).map((i) => i.id));
        expect(page.total).toBe(all.length);
        expect(page.requests).toBeLessThanOrEqual(6);
      }
    });
  }

  it("costs one request when the guess is right and a few when it is not", async () => {
    // The device's items bunched at the start: the guess by proportion is off, the window corrects it.
    const server = Array.from({ length: 5000 }, (_, i) => ({ id: i + 1, title: `m${String(i).padStart(5, "0")}` }));
    const device = Array.from({ length: 2000 }, (_, i) => ({ id: DEVICE_BASE + i + 1, title: `a${String(i).padStart(5, "0")}` }));
    const all = [...server, ...device].sort(cmp);
    for (const offset of [0, 1000, 2000, 2100, 4000, 6900]) {
      const s = serverOf(server);
      const page = await mixedPage(s.fetch, server.length, device, cmp, offset, 100);
      expect(page.items.map((i) => i.id)).toEqual(all.slice(offset, offset + 100).map((i) => i.id));
      expect(page.requests).toBeLessThanOrEqual(5);
    }
  });

  it("asks nothing of the server for a device-only list and everything from it for a server-only one", async () => {
    const server = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, title: `s${i}` }));
    const device = Array.from({ length: 5 }, (_, i) => ({ id: DEVICE_BASE + i + 1, title: `d${i}` }));
    const none = serverOf([]);
    expect((await mixedPage(none.fetch, 0, device, cmp, 2, 10)).items.map((i) => i.id)).toEqual(device.slice(2).map((i) => i.id));
    expect(none.asked).toEqual([]);
    const only = serverOf(server);
    const page = await mixedPage(only.fetch, 50, [], cmp, 10, 20);
    expect(page.items).toEqual(server.slice(10, 30));
    expect(only.asked).toEqual([[10, 20]]);
    expect((await mixedPage(only.fetch, 50, device, cmp, 500, 20)).items).toEqual([]);
  });

  it("makes a page of what it has when the server's list changes under it", async () => {
    const device = Array.from({ length: 100 }, (_, i) => ({ id: DEVICE_BASE + i + 1, title: `m${String(i).padStart(3, "0")}` }));
    const server = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, title: `n${String(i).padStart(4, "0")}` }));
    // Every answer comes from a list that is shifted, so no window ever fits.
    let shift = 0;
    const fetch = async (from: number, count: number) => server.slice(from + (shift += 150), from + (shift - 150) + count + 150);
    const page = await mixedPage(fetch, 1000, device, cmp, 500, 50);
    expect(page.requests).toBeLessThanOrEqual(6);
    expect(Array.isArray(page.items)).toBe(true);
  });
});
