// What the welcome assistant does at each tap (welcome.svelte.ts): the first start shows it, both
// ways lead on through the sign-in page's own functions, skipping and going back, and it does not
// come again by itself.
import { ApiError } from "./api";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Before the imports: api.ts reads the constant when it loads.
vi.hoisted(() => vi.stubEnv("VITE_AUDIUM_APP", "1"));

const data = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
});

const calls: string[] = [];
let deviceMode = false;
let connection: { server: string; token: string | null } | null = null;
let deviceResult: { started: true } | { started: false; problem: string } = { started: true };
let loginFails: unknown = null;

vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), currentConnection: () => connection }));
vi.mock("./localSource", () => ({ usesDevice: () => deviceMode }));
vi.mock("./deviceStart", () => ({ startDevice: async () => (calls.push("startDevice"), deviceResult) }));
vi.mock("./session.svelte", () => ({
  login: async (user: string, password: string, server: string) => {
    calls.push(`login:${user}:${password}:${server}`);
    if (loginFails) throw loginFails;
  },
}));
vi.mock("./router.svelte", () => ({ navigate: (path: string) => void calls.push(`navigate:${path}`) }));
vi.mock("./sourceSwitch.svelte", () => ({ switchTo: (kind: string) => void calls.push(`switchTo:${kind}`) }));

const W = await import("./welcome.svelte");
const { welcome } = W;

beforeEach(() => {
  data.clear();
  calls.length = 0;
  deviceMode = false;
  connection = null;
  deviceResult = { started: true };
  loginFails = null;
  W.closeWelcome();
  data.clear();
  W.initWelcome();
});

describe("the first start", () => {
  it("shows the assistant, at the welcome", () => {
    expect(welcome.open).toBe(true);
    expect(welcome.step).toBe("welcome");
    expect(welcome.reopened).toBe(false);
  });

  it("is not shown with a session, and not after logging out either", () => {
    connection = { server: "http://s", token: "t" };
    W.initWelcome();
    expect(welcome.open).toBe(false);
    // logged out later: the connection is gone, but the assistant was marked as seen
    connection = null;
    W.initWelcome();
    expect(welcome.open).toBe(false);
  });

  it("is not shown on the device's music", () => {
    deviceMode = true;
    W.initWelcome();
    expect(welcome.open).toBe(false);
    deviceMode = false;
    W.initWelcome();
    expect(welcome.open).toBe(false);
  });
});

describe("the steps", () => {
  it("go on from the welcome to the choice, and the choice to its way", () => {
    W.next();
    expect(welcome.step).toBe("choose");
    W.choose("server");
    expect(welcome.step).toBe("server");
  });

  it("go back from every step, and the first has nowhere to go", () => {
    W.back();
    expect(welcome.step).toBe("welcome");
    W.next();
    W.choose("device");
    W.back();
    expect(welcome.step).toBe("choose");
    W.back();
    expect(welcome.step).toBe("welcome");
  });

  it("clear an old message when the step changes", () => {
    W.next();
    W.choose("device");
    welcome.problem = "old";
    welcome.notice = "old";
    W.back();
    expect(welcome.problem + welcome.notice).toBe("");
  });
});

describe("skipping", () => {
  it("leads to the sign-in page, and the assistant stays away at the next start", () => {
    W.closeWelcome();
    expect(welcome.open).toBe(false);
    W.initWelcome();
    expect(welcome.open).toBe(false);
  });

  it("is only a start over for the next time when the app was closed in the middle", () => {
    W.next();
    expect(welcome.open).toBe(true);
    W.initWelcome(); // the app started again without finishing
    expect(welcome.open).toBe(true);
  });
});

describe("the way 'on this device'", () => {
  beforeEach(() => {
    W.next();
    W.choose("device");
  });

  it("starts the device's music and is done", async () => {
    await W.chooseFolder();
    expect(calls).toEqual(["startDevice"]);
    expect(welcome.open).toBe(false);
    expect(welcome.busy).toBe(false);
    W.initWelcome();
    expect(welcome.open).toBe(false);
  });

  it("is busy while it runs", async () => {
    const run = W.chooseFolder();
    expect(welcome.busy).toBe(true);
    await run;
    expect(welcome.busy).toBe(false);
  });

  it("stays and tells what to do when the permission or the folder fails", async () => {
    deviceResult = { started: false, problem: "Dieser Ordner lässt sich nicht lesen." };
    await W.chooseFolder();
    expect(welcome.open).toBe(true);
    expect(welcome.step).toBe("device");
    expect(welcome.problem).toBe("Dieser Ordner lässt sich nicht lesen.");
  });

  it("only hints when the folder dialog is closed, and tries again cleanly", async () => {
    deviceResult = { started: false, problem: "" };
    await W.chooseFolder();
    expect(welcome.problem).toBe("");
    expect(welcome.notice).toContain("kein Ordner");
    deviceResult = { started: true };
    await W.chooseFolder();
    expect(welcome.open).toBe(false);
  });
});

describe("the way 'with my server'", () => {
  beforeEach(() => {
    W.next();
    W.choose("server");
  });

  it("logs in like the sign-in page and opens the start page", async () => {
    await W.connect("192.168.1.5:8091", "anna", "secret");
    expect(calls).toEqual(["login:anna:secret:192.168.1.5:8091", "navigate:/"]);
    expect(welcome.open).toBe(false);
    expect(welcome.busy).toBe(false);
  });

  it("stays and says what to do when the server does not answer", async () => {
    loginFails = new ApiError(0, "unreachable", "x");
    await W.connect("nope", "anna", "secret");
    expect(welcome.open).toBe(true);
    expect(welcome.step).toBe("server");
    expect(welcome.problem).toContain("Prüfe die Adresse");
    expect(welcome.busy).toBe(false);
    expect(calls).toEqual(["login:anna:secret:nope"]);
  });

  it("leaves the device's music for the server's when it was opened from there", async () => {
    deviceMode = true;
    await W.connect("s", "anna", "secret");
    expect(calls).toEqual(["login:anna:secret:s", "switchTo:server"]);
  });
});

describe("opened again from the settings", () => {
  it("starts at the welcome, also after it was seen, and says it was opened again", () => {
    W.closeWelcome();
    W.next();
    W.reopenWelcome();
    expect(welcome).toMatchObject({ open: true, reopened: true, step: "welcome" });
  });

  it("closes back to the app and does not mark the next start", () => {
    W.reopenWelcome();
    W.closeWelcome();
    expect(welcome).toMatchObject({ open: false, reopened: false, step: "welcome" });
    W.initWelcome();
    expect(welcome.open).toBe(false);
  });
});
