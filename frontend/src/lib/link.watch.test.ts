// The app notices a change of network by itself: a regular ping while it is in front, and one at
// once when it comes back to the front or the kind of connection changes. Without any request
// running, leaving the home network (Wi-Fi to mobile data) must show the notice within about 10 s.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const win = new EventTarget();
const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
const connection = new EventTarget();
vi.stubGlobal("window", win);
vi.stubGlobal("document", doc);
vi.stubGlobal("navigator", { connection });

const { link, resetLink, watchLink, unwatchLink } = await import("./link.svelte");

let serverUp = true;
let hang = false; // the request neither fails nor answers (the old network is gone)
const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
  if (hang) {
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
  }
  if (!serverUp) return Promise.reject(new TypeError("Failed to fetch"));
  return Promise.resolve(new Response("{}", { status: 200 }));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  serverUp = true;
  hang = false;
  doc.visibilityState = "visible";
  fetchMock.mockClear();
  resetLink();
  watchLink();
});

afterEach(() => {
  unwatchLink();
  vi.useRealTimers();
});

describe("leaving the home network with nothing running", () => {
  it("shows the notice within 10 s", async () => {
    await vi.advanceTimersByTimeAsync(5000);
    expect(link.offline).toBe(false);
    serverUp = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(link.offline).toBe(true);
  });

  it("also when the request just hangs", async () => {
    hang = true;
    await vi.advanceTimersByTimeAsync(10_100);
    expect(link.offline).toBe(true);
  });

  it("goes back by itself when the server answers again", async () => {
    serverUp = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(link.offline).toBe(true);
    serverUp = true;
    await vi.advanceTimersByTimeAsync(6000);
    expect(link.offline).toBe(false);
  });

  it("stays online when the server is still reachable (VPN)", async () => {
    connection.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(link.offline).toBe(false);
  });

  it("does not count a single short gap", async () => {
    const before = link.downs;
    serverUp = false;
    await vi.advanceTimersByTimeAsync(3500);
    serverUp = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(link.offline).toBe(false);
    expect(link.downs).toBe(before);
  });
});

describe("in the background", () => {
  it("does not ping while hidden, and checks at once on return", async () => {
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    fetchMock.mockClear();
    serverUp = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).not.toHaveBeenCalled();
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(link.offline).toBe(true);
  });
});

describe("a change of the connection", () => {
  it("is checked at once", async () => {
    fetchMock.mockClear();
    connection.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
