// Learning how many tracks albums have, while online, for the albums that have downloaded tracks.
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const get = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ get }));

const { learnTotals, readTotals, unknownAlbums } = await import("./albumTotals");

beforeEach(() => {
  store.clear();
  get.mockReset();
});

describe("unknownAlbums", () => {
  it("leaves out albums whose size is known, once each", () => {
    expect(unknownAlbums([1, 2, 2, 3, 4], { "1": 10 }, new Set(["3"]))).toEqual([2, 4]);
  });
});

describe("learnTotals", () => {
  it("asks for each album and keeps the sizes per server", async () => {
    get.mockImplementation((path: string) => Promise.resolve({ track_count: Number(path.split("/")[2]) * 2 }));
    expect(await learnTotals("http://nas", [1, 2])).toBe(true);
    expect(readTotals("http://nas")).toEqual({ "1": 2, "2": 4 });
    expect(readTotals("http://other")).toEqual({});
  });

  it("keeps what it knew and adds to it", async () => {
    store.set("audium.albumTotals:http://nas", JSON.stringify({ "9": 5 }));
    get.mockResolvedValue({ track_count: 1 });
    await learnTotals("http://nas", [1]);
    expect(readTotals("http://nas")).toEqual({ "9": 5, "1": 1 });
  });

  it("skips an album the server no longer has and goes on", async () => {
    get.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ track_count: 3 });
    expect(await learnTotals("http://nas", [1, 2])).toBe(true);
    expect(readTotals("http://nas")).toEqual({ "2": 3 });
  });

  it("stops when the server cannot be reached, and says nothing was learnt", async () => {
    get.mockRejectedValue(new Error("offline"));
    expect(await learnTotals("http://nas", [1, 2])).toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
    expect(readTotals("http://nas")).toEqual({});
  });

  it("learns only some albums per run", async () => {
    get.mockResolvedValue({ track_count: 1 });
    await learnTotals(
      "http://nas",
      Array.from({ length: 100 }, (_, i) => i),
    );
    expect(get).toHaveBeenCalledTimes(40);
  });

  it("reads nothing from a damaged store", () => {
    store.set("audium.albumTotals:http://nas", "{oops");
    expect(readTotals("http://nas")).toEqual({});
  });
});
