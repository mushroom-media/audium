// The Android app already logged in to a server in the home network (session.svelte.ts): on
// Android 17 it asks for the local network before its first request at the start, so an update
// to an app targeting Android 17 does not leave it offline for good (localNetwork.svelte.ts).
import { beforeAll, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>([["audium.connection", JSON.stringify({ server: "http://192.168.1.20:8091", token: "t" })]]);
vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 17)" });
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});
const order: string[] = [];
const fetch = vi.fn((url: string): Promise<Response> => {
  order.push(`fetch ${new URL(url).pathname}`);
  return Promise.reject(new TypeError("blocked"));
});
vi.stubGlobal("fetch", fetch);
vi.stubGlobal("document", { documentElement: { dataset: {}, removeAttribute: vi.fn(), setAttribute: vi.fn(), lang: "" } });
vi.stubGlobal("window", {
  location: { pathname: "/", search: "" },
  addEventListener: vi.fn(),
  __TAURI_INTERNALS__: {
    invoke: (cmd: string) => {
      order.push(cmd);
      if (cmd === "plugin:audium|check_permissions") return Promise.resolve({ localNetwork: "prompt" });
      if (cmd === "plugin:audium|request_permissions") return Promise.resolve({ localNetwork: "denied" });
      return Promise.resolve(null);
    },
    transformCallback: () => 1,
  },
});

let S: typeof import("./session.svelte");
let N: typeof import("./localNetwork.svelte");
beforeAll(async () => {
  S = await import("./session.svelte");
  N = await import("./localNetwork.svelte");
});

describe("the Android app at the start", () => {
  it("asks for the local network before its first request", async () => {
    await S.loadSession().catch(() => {});
    const asked = order.indexOf("plugin:audium|request_permissions");
    expect(asked).toBeGreaterThanOrEqual(0);
    expect(asked).toBeLessThan(order.findIndex((o) => o.startsWith("fetch")));
    expect(N.localNetwork.denied).toBe(true);
  });

  it("does not ask again on every retry after a refusal", async () => {
    N.localNetwork.denied = true;
    order.length = 0;
    await S.loadSession().catch(() => {});
    expect(order).not.toContain("plugin:audium|request_permissions");
  });

  it("forgets the refusal once the server answers (allowed in the settings meanwhile)", async () => {
    N.localNetwork.denied = true;
    fetch.mockImplementation(() => Promise.resolve(Response.json({ theme: "system", language: "de" })));
    await S.loadSession();
    expect(N.localNetwork.denied).toBe(false);
  });
});
