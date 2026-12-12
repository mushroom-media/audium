// Android 17 blocks an app's way into the local network (a server at http://192.168.…) until the
// app holds ACCESS_LOCAL_NETWORK; the WebView inherits that. The app asks before it connects, and
// says what to do when it may not (localNetwork.svelte.ts).
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");
vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 17)" });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const calls: [string, unknown][] = [];
let answers: Record<string, string>[] = [];
vi.stubGlobal("window", {
  __TAURI_INTERNALS__: {
    invoke: (cmd: string, args: unknown) => {
      calls.push([cmd, args]);
      return Promise.resolve(answers.shift() ?? {});
    },
  },
});
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

let N: typeof import("./localNetwork.svelte");
let api: typeof import("./api");
beforeAll(async () => {
  N = await import("./localNetwork.svelte");
  api = await import("./api");
});
beforeEach(() => {
  calls.length = 0;
  answers = [];
  fetchMock.mockReset();
  N.localNetwork.denied = false;
});

const permissionCalls = () => calls.filter(([c]) => c.endsWith("_permissions"));

describe("addresses in the local network", () => {
  it.each([
    "http://192.168.1.20:8091",
    "http://10.0.0.5:8091",
    "http://172.16.3.4",
    "http://100.101.102.103:8091", // Tailscale (CGNAT counts as local on Android)
    "http://169.254.1.1",
    "http://nas.local:8091",
    "http://nas.fritz.box",
    "http://audium.lan",
    "http://nas:8091",
    "http://[fd12::1]:8091",
    "http://[fe80::1]:8091",
  ])("%s is local", (server) => expect(N.looksLocal(server)).toBe(true));

  it.each([
    "https://music.example.com",
    "http://8.8.8.8",
    "http://172.32.0.1",
    "http://100.128.0.1",
    "http://localhost:8095",
    "http://audium.localhost",
    "http://127.0.0.1",
    "http://[::1]:8091",
    "not a url",
  ])("%s is not", (server) => expect(N.looksLocal(server)).toBe(false));
});

describe("the permission for the local network", () => {
  it("asks nothing when it is granted already (or the Android is older than 17)", async () => {
    answers = [{ localNetwork: "granted" }];
    expect(await N.mayUseLocalNetwork("http://192.168.1.20:8091")).toBe(true);
    expect(permissionCalls().map(([c]) => c)).toEqual(["plugin:audium|check_permissions"]);
  });

  it("asks for it before a server in the local network", async () => {
    answers = [{ localNetwork: "prompt" }, { localNetwork: "granted" }];
    expect(await N.mayUseLocalNetwork("http://192.168.1.20:8091")).toBe(true);
    expect(permissionCalls()[1]).toEqual(["plugin:audium|request_permissions", { permissions: ["localNetwork"] }]);
    expect(N.localNetwork.denied).toBe(false);
  });

  it("does not ask for a server on the internet unless told to", async () => {
    expect(await N.mayUseLocalNetwork("https://music.example.com")).toBe(true);
    expect(permissionCalls()).toEqual([]);
  });

  it("remembers a refusal, so the app can say what to do", async () => {
    answers = [{ localNetwork: "prompt" }, { localNetwork: "denied" }];
    expect(await N.mayUseLocalNetwork("http://192.168.1.20:8091")).toBe(false);
    expect(N.localNetwork.denied).toBe(true);
  });
});

describe("logging in on Android 17", () => {
  it("asks for the local network before it looks for the server", async () => {
    answers = [{ localNetwork: "prompt" }, { localNetwork: "granted" }];
    fetchMock.mockRejectedValue(new TypeError("stop here"));
    await api.connectServer("http://192.168.1.20:8091", "a", "b").catch(() => {});
    expect(permissionCalls().slice(0, 2)).toEqual([
      ["plugin:audium|check_permissions", {}],
      ["plugin:audium|request_permissions", { permissions: ["localNetwork"] }],
    ]);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("says how to allow it when it was refused", async () => {
    answers = [{ localNetwork: "denied" }, { localNetwork: "denied" }];
    fetchMock.mockRejectedValue(new TypeError("blocked"));
    await expect(api.connectServer("http://192.168.1.20:8091", "a", "b")).rejects.toMatchObject({ code: "local_network" });
  });

  it("forgets an earlier refusal at the next login, so a typo is not blamed on the home network", async () => {
    N.localNetwork.denied = true;
    answers = [{ localNetwork: "granted" }];
    fetchMock.mockRejectedValue(new TypeError("no such host"));
    await expect(api.connectServer("https://typo.example.com", "a", "b")).rejects.toMatchObject({ code: "unreachable" });
  });

  it("asks after a failed try when a name on the internet points into the home network", async () => {
    answers = [{ localNetwork: "prompt" }, { localNetwork: "granted" }];
    fetchMock.mockRejectedValueOnce(new TypeError("blocked")).mockResolvedValue({ ok: true, json: async () => ({ server: "audium" }) });
    // The login itself is not part of this test: it stops after the server was found.
    await api.connectServer("https://music.example.com", "a", "b").catch(() => {});
    expect(permissionCalls()[1]).toEqual(["plugin:audium|request_permissions", { permissions: ["localNetwork"] }]);
    expect(fetchMock.mock.calls[1][0]).toBe("https://music.example.com/api/health");
  });
});
