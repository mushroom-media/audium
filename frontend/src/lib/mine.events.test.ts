// The live connection heals itself (mine.svelte.ts): without it the other devices stop seeing this
// one, e.g. the phone that played in the background for hours.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMediaToken = vi.fn(() => Promise.resolve());
const wireDevices = vi.fn();
let token: string | null = "secret";
vi.mock("./api", () => ({
  get: vi.fn(() => Promise.resolve([])),
  eventsUrl: () => "/events",
  currentConnection: () => ({ token }),
  refreshMediaToken,
}));
vi.mock("./devices.svelte", () => ({ deviceParams: () => ({}), unwireDevices: () => {}, wireDevices }));
vi.mock("./tabs.svelte", () => ({ onRole: () => {}, ready: Promise.resolve() }));
vi.mock("./ui.svelte", () => ({ ui: {} }));
vi.mock("./source.svelte", () => ({ can: () => true }));

class FakeSource {
  static CLOSED = 2;
  static all: FakeSource[] = [];
  readyState = 1;
  close = vi.fn(() => (this.readyState = 2));
  listeners = new Map<string, ((e: unknown) => void)[]>();
  constructor() {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, fn: (e: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  fire(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: "{}" });
  }
}
vi.stubGlobal("EventSource", FakeSource);

const { connectEvents, disconnectEvents } = await import("./mine.svelte");
const latest = () => FakeSource.all.at(-1)!;

async function connected() {
  connectEvents();
  await vi.advanceTimersByTimeAsync(0);
  latest().fire("open");
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.all = [];
  token = "secret";
  refreshMediaToken.mockClear();
  refreshMediaToken.mockImplementation(() => Promise.resolve());
});
afterEach(() => {
  disconnectEvents();
  vi.useRealTimers();
});

describe("a connection that was closed for good", () => {
  it("is tried again until the token can be renewed", async () => {
    await connected();
    refreshMediaToken.mockImplementationOnce(() => Promise.reject(new Error("no network")));
    latest().readyState = FakeSource.CLOSED;
    latest().fire("error");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(FakeSource.all).toHaveLength(1); // failed this time
    await vi.advanceTimersByTimeAsync(15_000);
    expect(FakeSource.all).toHaveLength(2);
  });

  it("is left alone after logging out", async () => {
    await connected();
    latest().readyState = FakeSource.CLOSED;
    latest().fire("error");
    disconnectEvents();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSource.all).toHaveLength(1);
    expect(refreshMediaToken).not.toHaveBeenCalled();
  });
});

describe("a connection that went silent", () => {
  it("is opened anew when the pings stop", async () => {
    await connected();
    latest().fire("ping");
    await vi.advanceTimersByTimeAsync(80_000);
    expect(FakeSource.all).toHaveLength(2);
    expect(FakeSource.all[0].close).toHaveBeenCalled();
  });

  it("stays while the pings come", async () => {
    await connected();
    for (let i = 0; i < 20; i++) {
      latest().fire("ping");
      await vi.advanceTimersByTimeAsync(15_000);
    }
    expect(FakeSource.all).toHaveLength(1);
  });

  it("stays while other events come: the server pings only when there is nothing else", async () => {
    await connected();
    latest().fire("ping");
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(10_000);
      latest().fire("device");
    }
    expect(FakeSource.all).toHaveLength(1);
  });

  it("is watched from its start once the server is known to ping", async () => {
    await connected();
    latest().fire("ping");
    await vi.advanceTimersByTimeAsync(80_000);
    latest().fire("open"); // the new one, silent before its first ping
    await vi.advanceTimersByTimeAsync(80_000);
    expect(FakeSource.all).toHaveLength(3);
  });

  it("stays with a server that never pings", async () => {
    await connected();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(FakeSource.all).toHaveLength(1);
  });

  it("is opened anew when the server no longer knows the device, not in a loop", async () => {
    await connected();
    const forgotten = () => (wireDevices.mock.lastCall![1] as () => void)();
    forgotten(); // just opened: not again at once
    expect(FakeSource.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(31_000);
    forgotten();
    expect(FakeSource.all).toHaveLength(2);
  });
});
