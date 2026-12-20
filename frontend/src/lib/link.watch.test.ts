// The app notices a change of network by itself: a regular ping while it is in front, and one at
// once when it comes back to the front or the kind of connection changes. Without any request
// running, leaving the home network (Wi-Fi to mobile data) must show the notice within about 10 s.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let win: EventTarget;
let connection: EventTarget;
let doc: EventTarget & { hidden: boolean };

const { link, resetLink } = await import("./link.svelte");
const { watchServer } = await import("./linkWatch");

let serverUp = true;
const fetchMock = vi.fn(() => {
  if (!serverUp) return Promise.reject(new TypeError("Failed to fetch"));
  return Promise.resolve(new Response("{}", { status: 200 }));
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  serverUp = true;
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  connection = new EventTarget();
  vi.stubGlobal("navigator", { connection });
  fetchMock.mockClear();
  resetLink();
  watchServer();
});

afterEach(() => {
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

  it("goes back by itself when the server answers again", async () => {
    serverUp = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(link.offline).toBe(true);
    serverUp = true;
    await vi.advanceTimersByTimeAsync(6000);
    expect(link.offline).toBe(false);
  });

  it("stays online when the server is still reachable (VPN)", async () => {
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
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    fetchMock.mockClear();
    serverUp = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).not.toHaveBeenCalled();
    doc.hidden = false;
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

describe("the system says it is back online", () => {
  it("is checked at once", async () => {
    fetchMock.mockClear();
    win.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
