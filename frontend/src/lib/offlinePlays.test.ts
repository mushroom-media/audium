// Plays while offline (offlinePlays.ts): kept on the device, reported later with when they were;
// what the server took or no longer knows goes, the rest waits for the next time.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const sent: unknown[] = [];
let answer: (body: { track_id: number }) => Promise<unknown> = () => Promise.resolve({ id: 1 });
vi.mock("./api", () => ({
  currentConnection: () => ({ server: "http://nas:8091", token: "t" }),
  post: (path: string, body: { track_id: number }) => {
    sent.push([path, body]);
    return answer(body);
  },
}));

let P: typeof import("./offlinePlays");
beforeAll(async () => {
  P = await import("./offlinePlays");
});
beforeEach(() => {
  store.clear();
  sent.length = 0;
  answer = () => Promise.resolve({ id: 1 });
});

describe("plays while offline", () => {
  it("are kept with their time and the time they really sounded", () => {
    const a = P.keepPlay({ track_id: 7, played_ms: 0, context: "album:3" }, 1_000);
    const b = P.keepPlay({ track_id: 8 }, 2_000);
    expect([a, b]).toEqual([-1, -2]);
    P.keepListened(a, 5000);
    P.keepListened(a, 3000); // only grows
    expect(JSON.parse(store.get("audium.offlinePlays:http://nas:8091")!)[0]).toMatchObject({
      track_id: 7,
      listened_ms: 5000,
      played_at: 1_000,
      context: "album:3",
    });
  });

  it("are reported later with when they were, and go once the server took them", async () => {
    P.keepPlay({ track_id: 7 }, 1_000);
    P.keepPlay({ track_id: 8 }, 2_000);
    await P.sendPlays();
    expect(sent).toEqual([
      ["/history", { track_id: 7, played_ms: 0, listened_ms: null, context: null, played_at: 1_000 }],
      ["/history", { track_id: 8, played_ms: 0, listened_ms: null, context: null, played_at: 2_000 }],
    ]);
    expect(JSON.parse(store.get("audium.offlinePlays:http://nas:8091")!)).toEqual([]);
  });

  it("drops a track the server no longer has, and keeps the rest when the server is away again", async () => {
    P.keepPlay({ track_id: 404 }, 1_000);
    P.keepPlay({ track_id: 8 }, 2_000);
    answer = (b) => (b.track_id === 404 ? Promise.reject({ status: 404 }) : Promise.reject({ status: 0 }));
    await P.sendPlays();
    expect(JSON.parse(store.get("audium.offlinePlays:http://nas:8091")!).map((p: { track_id: number }) => p.track_id)).toEqual([8]);
  });

  it("names a mix played offline as the mix, and does not let a play the server refuses hold up the rest", async () => {
    P.keepPlay({ track_id: 7, context: "playlist:-5" }, 1_000);
    P.keepPlay({ track_id: 8, context: "playlist:3" }, 2_000);
    answer = (b) => (b.track_id === 7 ? Promise.reject({ status: 422 }) : Promise.resolve({ id: 2 }));
    await P.sendPlays();
    expect((sent[0] as [string, { context: string }])[1].context).toBe("auto:5");
    expect((sent[1] as [string, { context: string }])[1].context).toBe("playlist:3");
    expect(JSON.parse(store.get("audium.offlinePlays:http://nas:8091")!)).toEqual([]);
  });
});
