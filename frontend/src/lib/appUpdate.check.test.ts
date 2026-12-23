import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The check by hand (Settings > About) tries again when GitHub does not answer.
let outcomes: (string | null | Error)[] = [];
let calls = 0;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    calls++;
    const next = outcomes.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next ?? null);
  },
}));

async function load() {
  vi.stubEnv("VITE_AUDIUM_APP", "1");
  vi.resetModules();
  return import("./appUpdate.svelte");
}

describe("checkForAppUpdate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("tries again after a failure and then finds the result", async () => {
    outcomes = [new Error("no response"), new Error("no response"), null];
    const { appUpdate, checkForAppUpdate } = await load();
    const done = checkForAppUpdate();
    await vi.runAllTimersAsync();
    await done;
    expect(calls).toBe(3);
    expect(appUpdate.result).toBe("latest");
    expect(appUpdate.checking).toBe(false);
  });

  it("takes a version that arrives on a retry", async () => {
    outcomes = [new Error("no response"), "0.9.0"];
    const { appUpdate, checkForAppUpdate } = await load();
    const done = checkForAppUpdate();
    await vi.runAllTimersAsync();
    await done;
    expect(appUpdate.version).toBe("0.9.0");
    expect(appUpdate.result).toBeNull();
  });

  it("gives up after 5 retries (6 tries) and reports the failure", async () => {
    outcomes = Array.from({ length: 10 }, () => new Error("no response"));
    const { appUpdate, checkForAppUpdate, CHECK_RETRIES } = await load();
    const done = checkForAppUpdate();
    await vi.runAllTimersAsync();
    await done;
    expect(CHECK_RETRIES).toBe(5);
    expect(calls).toBe(6);
    expect(appUpdate.result).toBe("failed");
    expect(appUpdate.checking).toBe(false);
  });

  it("keeps showing the search while it waits for the next try", async () => {
    outcomes = [new Error("no response"), null];
    const { appUpdate, checkForAppUpdate } = await load();
    const done = checkForAppUpdate();
    await vi.advanceTimersByTimeAsync(1000);
    expect(appUpdate.checking).toBe(true);
    expect(appUpdate.result).toBeNull();
    await vi.runAllTimersAsync();
    await done;
    expect(calls).toBe(2);
  });
});
