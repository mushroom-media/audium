// A short gap must not show (no notice, no failed request), a long one shows the notice; requests
// wait for the server and go again, pages opened meanwhile get their last answer from the cache.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, v),
  removeItem: (k: string) => void storage.delete(k),
  key: () => null,
  length: 0,
});

const { get, post, setWaitForServer } = await import("./api");
const { GRACE_MS, link, resetLink } = await import("./link.svelte");
const { clearCache } = await import("./offlineCache");

let serverUp = true;
let proxyTimeout = false; // a proxy answers 504 for requests, the server itself (health) is fine
const calls: string[] = [];

function fakeFetch(url: string, init?: RequestInit) {
  calls.push(`${init?.method ?? "GET"} ${url}`);
  if (!serverUp) return Promise.reject(new TypeError("Failed to fetch"));
  if (proxyTimeout && !url.endsWith("/health")) return Promise.resolve(new Response("", { status: 504 }));
  const body = url.endsWith("/health") ? { status: "ok" } : { url, n: calls.length };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  serverUp = true;
  proxyTimeout = false;
  calls.length = 0;
  resetLink();
  clearCache();
  setWaitForServer(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a gap of 2 s", () => {
  it("shows no notice, and the request answers once the server is back", async () => {
    serverUp = false;
    let answer: unknown;
    const pending = get<{ url: string }>("/albums/1").then((r) => (answer = r));
    await vi.advanceTimersByTimeAsync(2000);
    expect(link.offline).toBe(false);
    expect(answer).toBeUndefined();
    serverUp = true;
    await vi.advanceTimersByTimeAsync(2000);
    await pending;
    expect((answer as { url: string }).url).toContain("/albums/1");
    expect(link.offline).toBe(false);
  });
});

describe("a gap of 30 s", () => {
  it("shows the notice after the grace period, and an action is sent once the server is back", async () => {
    serverUp = false;
    let done = false;
    const action = post("/tracks/5/favorite").then(() => (done = true));
    await vi.advanceTimersByTimeAsync(GRACE_MS - 100);
    expect(link.offline).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(link.offline).toBe(true);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(done).toBe(false);
    serverUp = true;
    await vi.advanceTimersByTimeAsync(5000);
    await action;
    expect(done).toBe(true);
    expect(link.offline).toBe(false);
    expect(calls.filter((c) => c.startsWith("POST")).length).toBeGreaterThanOrEqual(2); // tried, then sent
  });

  it("answers a page from the cache while the server is away", async () => {
    const fresh = await get<{ n: number }>("/albums/7");
    serverUp = false;
    await vi.advanceTimersByTimeAsync(0);
    const during = get<{ n: number }>("/albums/7");
    await vi.advanceTimersByTimeAsync(GRACE_MS + 100);
    expect(await during).toEqual(fresh);
    expect(link.offline).toBe(true);
  });

  it("keeps the pages' answers across a restart", async () => {
    await get("/albums/9");
    await vi.advanceTimersByTimeAsync(2000); // written to localStorage a little later
    expect([...storage.values()].some((v) => v.includes("/albums/9"))).toBe(true);
    await get("/admin/jobs"); // not a page worth keeping
    await vi.advanceTimersByTimeAsync(2000);
    expect([...storage.values()].some((v) => v.includes("/admin/jobs"))).toBe(false);
  });
});

describe("at start", () => {
  it("fails at once, so the remembered session can stand in", async () => {
    setWaitForServer(false);
    serverUp = false;
    await expect(get("/auth/me")).rejects.toMatchObject({ code: "unreachable" });
  });
});

describe("cancelled", () => {
  it("stops waiting when the page aborts the request", async () => {
    serverUp = false;
    const ctl = new AbortController();
    const pending = get("/albums/1", undefined, ctl.signal);
    const check = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(1000);
    ctl.abort();
    await check;
  });
});

describe("the server is there, one request fails", () => {
  it("goes a few times, then fails instead of for ever", async () => {
    proxyTimeout = true;
    const pending = get("/albums/1");
    const check = expect(pending).rejects.toMatchObject({ code: "unreachable" });
    await vi.advanceTimersByTimeAsync(20_000);
    await check;
    expect(calls.filter((c) => c.endsWith("/albums/1")).length).toBe(4); // first try + 3
    expect(link.offline).toBe(false);
  });

  it("does not send a change twice that a proxy may have passed on", async () => {
    proxyTimeout = true;
    const check = expect(post("/playlists/1/items", { track_ids: [1] })).rejects.toMatchObject({ code: "unreachable" });
    await vi.advanceTimersByTimeAsync(5000);
    await check;
    expect(calls.filter((c) => c.startsWith("POST")).length).toBe(1);
  });
});
