// This device reports what it plays (devices.svelte.ts) only while its event connection is open:
// the server knows the device only from that connection and answers a report before it with 404.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const put = vi.fn(() => Promise.resolve());
vi.mock("./api", () => ({
  put,
  get: vi.fn(() => Promise.resolve([])),
  del: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  isApp: false,
}));
vi.mock("./player.svelte", () => ({
  control: { remote: null },
  localPlayer: { queue: { pos: 0, tracks: [], order: [] } },
}));
vi.mock("./playerLink", () => ({
  playerStatus: () => ({ playing: false }),
  queueWindow: () => ({ offset: 0, tracks: [] }),
  runCommand: vi.fn(),
  watchPlayer: () => {},
  WINDOW_SIZE: 100,
}));
vi.mock("./remotePlayer.svelte", () => ({ RemotePlayer: class {} }));
vi.mock("./tabs.svelte", () => ({
  tabs: { role: "leader" },
  onRole: () => {},
  shareTarget: () => {},
  targetSync: {},
  TabRemote: class {},
}));
vi.mock("./ui.svelte", () => ({ toast: vi.fn() }));
vi.mock("./i18n.svelte", () => ({ t: (s: string) => s }));
vi.stubGlobal("localStorage", {
  getItem: () => "dev-1",
  setItem: () => {},
  removeItem: () => {},
});

/** A stand-in for the EventSource: fire() delivers an event to the listeners the module added. */
class FakeSource {
  listeners = new Map<string, ((e: unknown) => void)[]>();
  addEventListener(type: string, fn: (e: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  fire(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: "{}" });
  }
}

let D: typeof import("./devices.svelte");
beforeAll(async () => {
  D = await import("./devices.svelte");
});
afterEach(() => {
  D.unwireDevices();
  put.mockClear();
  vi.useRealTimers();
});

const stateReports = () => put.mock.calls.filter((c) => String((c as unknown[])[0]).endsWith("/state")).length;

// The player's changes call reportState() from an $effect, which does not run in these node tests.
describe("reporting this device's state", () => {
  it("waits until the event connection is open", async () => {
    vi.useFakeTimers();
    const source = new FakeSource();
    D.wireDevices(source as unknown as EventSource);
    D.reportState();
    await vi.advanceTimersByTimeAsync(1000);
    expect(stateReports()).toBe(0);

    source.fire("open");
    await vi.advanceTimersByTimeAsync(1000);
    expect(stateReports()).toBe(1);
  });

  it("pauses while the connection is lost", async () => {
    vi.useFakeTimers();
    const source = new FakeSource();
    D.wireDevices(source as unknown as EventSource);
    source.fire("open");
    await vi.advanceTimersByTimeAsync(1000);
    source.fire("error");
    D.reportState();
    await vi.advanceTimersByTimeAsync(1000);
    expect(stateReports()).toBe(1);
  });
});

describe("a device the server no longer knows", () => {
  it("connects anew when a report is answered with 404", async () => {
    vi.useFakeTimers();
    const again = vi.fn();
    const source = new FakeSource();
    D.wireDevices(source as unknown as EventSource, again);
    put.mockImplementationOnce(() => Promise.reject({ status: 500 }));
    source.fire("open");
    await vi.advanceTimersByTimeAsync(1000);
    expect(again).not.toHaveBeenCalled();
    put.mockImplementationOnce(() => Promise.reject({ status: 404 }));
    D.reportState();
    await vi.advanceTimersByTimeAsync(1000);
    expect(again).toHaveBeenCalledOnce();
  });
});
