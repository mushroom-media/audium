// The source layer (source.ts): requests go to the active source when it answers them itself,
// else to the server as before; capabilities say what a source has.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const fetched: string[] = [];
vi.stubGlobal("fetch", (url: string) => {
  fetched.push(url);
  return Promise.resolve(new Response(JSON.stringify({ from: "server" }), { status: 200, headers: { "Content-Type": "application/json" } }));
});

const { get, post, coverUrl, streamUrl, ApiError } = await import("./api");
const { ALL, activeSource, can, serverSource, useSource } = await import("./source.svelte");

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

  it("gives a source's media the parameters", () => {
    useSource({ kind: "local", can: ALL, handle: async () => null, mediaUrl: (path, params) => `local:${path}?${JSON.stringify(params)}` });
    expect(streamUrl(5, "raw")).toBe('local:/tracks/5/stream?{"format":"raw"}');
  });

  it("drops a late answer of a request the page cancelled meanwhile", async () => {
    let answer: (v: unknown) => void = () => {};
    useSource({ kind: "local", can: ALL, handle: () => new Promise((r) => (answer = r)) });
    const ctrl = new AbortController();
    const pending = get("/search", { q: "bea" }, ctrl.signal);
    ctrl.abort();
    answer({ tracks: ["late"] });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("passes on a source's ApiError as the pages know it", async () => {
    useSource({
      kind: "local",
      can: ALL,
      handle: async () => {
        throw new ApiError(404, "not_found", "gone");
      },
    });
    await expect(get("/albums/9")).rejects.toMatchObject({ status: 404, code: "not_found" });
  });
});
