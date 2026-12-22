// The media token of an app is renewed before it expires, also when a try fails (no network just then).
import { afterEach, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", {
  getItem: (key: string) => (key === "audium.connection" ? JSON.stringify({ server: "https://music.example", token: "t" }) : null),
  setItem: () => {},
  removeItem: () => {},
});
const { refreshMediaToken } = await import("./api");

afterEach(() => vi.useRealTimers());

it("tries again after a failed renewal", async () => {
  vi.useFakeTimers();
  let online = true;
  const fetch = vi.fn(() => {
    if (!online) return Promise.reject(new TypeError("Failed to fetch"));
    const body = JSON.stringify({ token: "m", expires_at: Date.now() });
    return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }));
  });
  vi.stubGlobal("fetch", fetch);
  await refreshMediaToken();
  online = false;
  await vi.advanceTimersByTimeAsync(61_000);
  const failed = fetch.mock.calls.length;
  expect(failed).toBeGreaterThan(1);
  online = true;
  await vi.advanceTimersByTimeAsync(61_000);
  expect(fetch.mock.calls.length).toBeGreaterThan(failed);
});
