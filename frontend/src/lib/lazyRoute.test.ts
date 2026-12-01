import { afterEach, describe, expect, it, vi } from "vitest";
import type { Component } from "svelte";
import { lazyRoute, preloadRoutes, reloadOnce } from "./lazyRoute.svelte";

const Page = (() => {}) as unknown as Component<{ id: string }>;
type Module = { default: Component<{ id: string }> };

describe("lazyRoute", () => {
  it("loads the page once, on first use", async () => {
    const loader = vi.fn(async () => ({ default: Page }));
    const route = lazyRoute(loader);
    expect(loader).not.toHaveBeenCalled();
    expect(route.component).toBeNull();
    expect(route.component).toBeNull();
    await route.load();
    expect(route.component).toBe(Page);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("reloads the app when a needed page is missing", async () => {
    const onFail = vi.fn(() => true);
    const route = lazyRoute(vi.fn<() => Promise<Module>>().mockRejectedValue(new Error("404")), onFail);
    await route.load();
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(route.failed).toBe(false); // the reload takes over
  });

  it("shows the failure when no reload helps, and loads again on retry", async () => {
    const loader = vi
      .fn<() => Promise<Module>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ default: Page });
    const route = lazyRoute(loader, () => false);
    await route.load();
    expect(route.failed).toBe(true);
    expect(route.component).toBeNull();
    expect(loader).toHaveBeenCalledTimes(1); // reading the page does not retry on its own
    route.retry();
    expect(route.failed).toBe(false);
    await vi.waitFor(() => expect(route.component).toBe(Page));
  });

  it("keeps a failed preload quiet: no reload, no message, the page loads when opened", async () => {
    const onFail = vi.fn(() => true);
    const loader = vi
      .fn<() => Promise<Module>>()
      .mockRejectedValueOnce(new Error("flaky"))
      .mockResolvedValueOnce({ default: Page });
    const route = lazyRoute(loader, onFail);
    await route.load({ quiet: true });
    expect(onFail).not.toHaveBeenCalled();
    expect(route.failed).toBe(false);
    await route.load();
    expect(route.component).toBe(Page);
  });

  it("reports the failure when the page was opened while the quiet preload ran", async () => {
    let reject!: (e: Error) => void;
    const loader = vi.fn(() => new Promise<Module>((_, r) => (reject = r)));
    const route = lazyRoute(loader, () => false);
    const preload = route.load({ quiet: true });
    void route.component; // opened meanwhile: joins the running load
    reject(new Error("404"));
    await preload;
    expect(loader).toHaveBeenCalledTimes(1);
    expect(route.failed).toBe(true);
  });
});

describe("preloadRoutes", () => {
  afterEach(() => vi.useRealTimers());

  it("loads every page quietly after the delay", () => {
    vi.useFakeTimers();
    const routes = [{ load: vi.fn(async () => {}) }, { load: vi.fn(async () => {}) }];
    preloadRoutes(routes, 4000);
    vi.advanceTimersByTime(3999);
    expect(routes[0].load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1 + 5000);
    for (const r of routes) expect(r.load).toHaveBeenCalledWith({ quiet: true });
  });
});

describe("reloadOnce", () => {
  function memory() {
    const data: Record<string, string> = {};
    return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
  }

  it("reloads once, then not again within a minute", () => {
    const s = memory();
    const reload = vi.fn();
    expect(reloadOnce(s, reload, true, 1_000_000)).toBe(true);
    expect(reloadOnce(s, reload, true, 1_030_000)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnce(s, reload, true, 1_061_000)).toBe(true);
  });

  it("does not reload offline", () => {
    const reload = vi.fn();
    expect(reloadOnce(memory(), reload, false, 1_000_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload when the guard cannot be stored", () => {
    const reload = vi.fn();
    const s = { getItem: () => null, setItem: () => { throw new Error("blocked"); } };
    expect(reloadOnce(s, reload, true, 1_000_000)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
