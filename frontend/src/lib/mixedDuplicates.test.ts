import { describe, expect, it } from "vitest";
import { albumKey, loadServerIndex, twinAlbums, twinArtists } from "./mixedDuplicates";

describe("when two albums are the same", () => {
  it("compares artist and title the way the server sorts them", () => {
    expect(albumKey({ artist: "The Beatles", title: "Abbey  Road" })).toBe(albumKey({ artist: "BEATLES", title: "abbey road" }));
    expect(albumKey({ artist: "Björk", title: "Homogenic" })).toBe(albumKey({ artist: "Bjork", title: "HOMOGENIC" }));
    expect(albumKey({ artist: "A", title: "X" })).not.toBe(albumKey({ artist: "B", title: "X" }));
    expect(albumKey({ artist: "A", title: "X" })).not.toBe(albumKey({ artist: "A", title: "X (Deluxe)" }));
  });
});

describe("the server's index", () => {
  it("reads all pages of albums and artists", async () => {
    const albums = Array.from({ length: 1203 }, (_, i) => ({ id: i + 1, title: `Album ${i}`, artist: `Artist ${i % 7}` }));
    const artists = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `Artist ${i}` }));
    const asked: string[] = [];
    const index = await loadServerIndex(async (path, params) => {
      asked.push(`${path}@${params.offset}`);
      const all = path === "/albums" ? albums : artists;
      const from = Number(params.offset);
      return { items: all.slice(from, from + Number(params.limit)), total: all.length };
    });
    expect(asked).toEqual(["/albums@0", "/albums@500", "/albums@1000", "/artists@0"]);
    expect(index.albums.size).toBe(1203);
    expect(index.artists.get("artist 3")).toBe(4);
  });

  it("stops at a page that is not full, also without a total", async () => {
    const asked: number[] = [];
    await loadServerIndex(async (_path, params) => (asked.push(Number(params.offset)), { items: [], total: null }));
    expect(asked).toEqual([0, 0]);
  });

  it("finds the device's albums and artists the server has", async () => {
    const index = await loadServerIndex(async (path) => ({
      items: path === "/albums" ? [{ id: 1, title: "Same", artist: "Band" }] : [{ id: 9, name: "The Band" }],
      total: 1,
    }));
    const albums = [
      { id: 101, title: "same", artist: "band" },
      { id: 102, title: "Other", artist: "Band" },
    ];
    expect([...twinAlbums(albums, index)]).toEqual([101]);
    expect([
      ...twinArtists(
        [
          { id: 201, name: "BAND" },
          { id: 202, name: "Solo" },
        ],
        index,
      ),
    ]).toEqual([[201, 9]]);
  });
});
