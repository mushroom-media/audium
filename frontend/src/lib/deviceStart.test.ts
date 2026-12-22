// The app without a server, started from the sign-in page or the welcome assistant (deviceStart.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("VITE_AUDIUM_APP", "1");

const calls: string[] = [];
let permitted = true;
let roots: unknown[] = [];
let folder: string | null = "/music";
let failWith: unknown = null;

vi.mock("./localSource", () => ({
  mayReadMusic: async () => permitted,
  pickFolder: async () => {
    calls.push("pick_folder");
    return folder;
  },
  folderError: (e: unknown) => `folder:${String(e)}`,
  setUsesDevice: (on: boolean) => calls.push(`device:${on}`),
  local: async (command: string) => {
    calls.push(command);
    if (failWith && command === "scan") throw failWith;
    return command === "roots" ? roots : null;
  },
}));
vi.mock("./session.svelte", () => ({ loadSession: async () => void calls.push("loadSession") }));
vi.mock("./router.svelte", () => ({ navigate: (path: string) => void calls.push(`navigate:${path}`) }));
vi.mock("./player.svelte", () => ({ player: { forgetQueue: () => void calls.push("forgetQueue") } }));

const { startDevice } = await import("./deviceStart");

beforeEach(() => {
  calls.length = 0;
  permitted = true;
  roots = [];
  folder = "/music";
  failWith = null;
});

describe("startDevice", () => {
  it("asks for a folder, scans it and opens the library", async () => {
    expect(await startDevice()).toEqual({ started: true });
    expect(calls).toEqual(["roots", "pick_folder", "add_root", "scan", "forgetQueue", "device:true", "loadSession", "navigate:/"]);
  });

  it("goes straight back to folders chosen before", async () => {
    roots = [{ id: 1 }];
    expect(await startDevice()).toEqual({ started: true });
    expect(calls).not.toContain("pick_folder");
    expect(calls).toContain("scan");
  });

  it("says what to do when the permission is refused, and starts nothing", async () => {
    permitted = false;
    const result = await startDevice();
    expect(result).toMatchObject({ started: false });
    expect(result.started === false && result.problem).toContain("Zugriff auf Musik");
    expect(calls).toEqual([]);
  });

  it("is not an error when the folder dialog is closed", async () => {
    folder = null;
    expect(await startDevice()).toEqual({ started: false, problem: "" });
    expect(calls).not.toContain("scan");
  });

  it("explains a folder that cannot be used, and does not stay in the device mode", async () => {
    failWith = "overlaps:/music";
    expect(await startDevice()).toEqual({ started: false, problem: "folder:overlaps:/music" });
    expect(calls.at(-1)).toBe("device:false");
  });
});

describe("startDevice in the web build", () => {
  it("does nothing", async () => {
    vi.stubEnv("VITE_AUDIUM_APP", "");
    vi.resetModules();
    const web = await import("./deviceStart");
    expect(await web.startDevice()).toEqual({ started: false, problem: "" });
    expect(calls).toEqual([]);
    vi.stubEnv("VITE_AUDIUM_APP", "1");
  });
});
