// The source layer (source.ts): requests go to the active source when it answers them itself,
// else to the server as before; capabilities say what a source has.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const fetched: string[] = [];
vi.stubGlobal("fetch", (url: string) => {
  fetched.push(url);
  return Promise.resolve(new Response(JSON.stringify({ from: "server" }), { status: 200, headers: { "Content-Type": "application/json" } }));
});

const { get, post, coverUrl } = await import("./api");
const { ALL, activeSource, can, serverSource, useSource } = await import("./source");

afterEach(() => useSource(serverSource));

describe("the source layer", () => {
  it("sends everything to the server by default, which can do everything", async () => {
    expect(activeSource().kind).toBe("server");
    expect(await get("/albums", { limit: 2 })).toEqual({ from: "server" });
    expect(fetched.at(-1)).toContain("/api/v1/albums?limit=2");
    for (const f of Object.keys(ALL) as (keyof typeof ALL)[]) expect(can(f)).toBe(true);
  });

  it("lets a source of its own answer in the API's shapes, without the server", async () => {
    const seen: unknown[] = [];
    useSource({
      kind: "local",
      can: { ...ALL, analysis: false, discover: false, users: false, remote: false, admin: false, radio: false },
      handle: async (method, path, params, body) => {
        seen.push([method, path, params, body]);
        return { from: "device" };
      },
      mediaUrl: (path) => `audium-local://localhost${path}`,
    });
    const before = fetched.length;
    expect(await get("/albums", { limit: 2 })).toEqual({ from: "device" });
    expect(await post("/playlists", { name: "Mine" })).toEqual({ from: "device" });
    expect(fetched.length).toBe(before);
    expect(seen).toEqual([
      ["GET", "/albums", { limit: 2 }, undefined],
      ["POST", "/playlists", undefined, { name: "Mine" }],
    ]);
    expect(coverUrl("abc", 256)).toBe("audium-local://localhost/covers/abc/256");
    expect(can("analysis")).toBe(false);
    expect(can("discover")).toBe(false);
  });
});
