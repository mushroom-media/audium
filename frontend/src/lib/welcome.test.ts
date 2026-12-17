// The welcome assistant's rules (welcome.ts): the three steps, who sees it at the start, what it
// tells when connecting fails.
import { describe, expect, it, vi } from "vitest";
import { i18n } from "./i18n.svelte";
import { ApiError } from "./api";
import {
  alreadySetUp,
  connectProblem,
  isFirstStart,
  markWelcomeSeen,
  nextStep,
  previousStep,
  stepNumber,
  stepTitle,
  welcomeSeen,
  STEP_TOTAL,
  type Start,
} from "./welcome";

const fresh: Start = { app: true, loggedIn: false, device: false, seen: false };

describe("the steps", () => {
  it("are three screens at most: the way the user chose is the third", () => {
    expect(STEP_TOTAL).toBe(3);
    expect(["welcome", "choose", "device", "server"].map((s) => stepNumber(s as never))).toEqual([1, 2, 3, 3]);
  });

  it("go forward from the welcome to the choice, which leads to its own step", () => {
    expect(nextStep("welcome")).toBe("choose");
    expect(nextStep("choose")).toBe("choose");
    expect(nextStep("device")).toBe("device");
  });

  it("go back one by one; the first has nothing before it", () => {
    expect(previousStep("welcome")).toBeNull();
    expect(previousStep("choose")).toBe("welcome");
    expect(previousStep("device")).toBe("choose");
    expect(previousStep("server")).toBe("choose");
  });

  it("have a headline each, in the language of the user", () => {
    const titles = (["welcome", "choose", "device", "server"] as const).map(stepTitle);
    expect(new Set(titles).size).toBe(4);
    i18n.lang = "en";
    expect(stepTitle("welcome")).toBe("Welcome to audium");
    i18n.lang = "de";
    expect(stepTitle("welcome")).toBe("Willkommen bei audium");
  });
});

describe("who sees the assistant at the start", () => {
  it("the very first start of an app does", () => {
    expect(isFirstStart(fresh)).toBe(true);
  });

  it("nobody else does: not the web, not a login, not the device's music, not a second time", () => {
    expect(isFirstStart({ ...fresh, app: false })).toBe(false);
    expect(isFirstStart({ ...fresh, loggedIn: true })).toBe(false);
    expect(isFirstStart({ ...fresh, device: true })).toBe(false);
    expect(isFirstStart({ ...fresh, seen: true })).toBe(false);
  });

  it("an app set up before the assistant existed counts as having seen it", () => {
    expect(alreadySetUp({ ...fresh, loggedIn: true })).toBe(true);
    expect(alreadySetUp({ ...fresh, device: true })).toBe(true);
    expect(alreadySetUp(fresh)).toBe(false);
    expect(alreadySetUp({ ...fresh, loggedIn: true, seen: true })).toBe(false);
    expect(alreadySetUp({ ...fresh, app: false, loggedIn: true })).toBe(false);
  });
});

describe("remembering that it was seen, on the device", () => {
  it("is not seen at first, and seen once marked", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(welcomeSeen(storage)).toBe(false);
    markWelcomeSeen(storage);
    expect(welcomeSeen(storage)).toBe(true);
  });

  it("survives a storage that refuses (private mode): not seen, and no error", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(welcomeSeen(broken)).toBe(false);
    expect(() => markWelcomeSeen(broken)).not.toThrow();
    expect(welcomeSeen(undefined)).toBe(false);
    expect(() => markWelcomeSeen(undefined)).not.toThrow();
  });

  it("uses the browser's storage when none is given", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    expect(welcomeSeen()).toBe(false);
    markWelcomeSeen();
    expect(welcomeSeen()).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("a browser that refuses even to name its storage", () => {
  it("counts as not seen", () => {
    vi.stubGlobal("localStorage", undefined);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("denied");
      },
    });
    expect(welcomeSeen()).toBe(false);
    expect(() => markWelcomeSeen()).not.toThrow();
    // @ts-expect-error put back what the test took away
    delete globalThis.localStorage;
    vi.unstubAllGlobals();
  });
});

describe("what it says when connecting fails", () => {
  it("names the way out for a server that does not answer", () => {
    const text = connectProblem(new ApiError(0, "unreachable", "Server nicht erreichbar. Stimmt die Adresse?"));
    expect(text).toContain("192.168.1.5:8091");
    expect(text).toContain("VPN");
  });

  it("says when something else than audium answers", () => {
    expect(connectProblem(new ApiError(0, "not_audium", "Das ist kein audium-Server."))).toContain("8091");
  });

  it("asks to check the login, and says how long to wait after too many tries", () => {
    expect(connectProblem(new ApiError(401, "unauthorized", "x"))).toContain("Prüfe beides");
    expect(connectProblem(new ApiError(429, "rate", "x", 30))).toContain("30");
    expect(connectProblem(new ApiError(429, "rate", "x"))).toContain("60");
  });

  it("passes on another error's own text (the hint about the home network is one)", () => {
    expect(connectProblem(new ApiError(0, "local_network", "Erlaube es in den Einstellungen"))).toBe("Erlaube es in den Einstellungen");
  });

  it("falls back to a general hint for what is not an API error", () => {
    expect(connectProblem(new TypeError("fetch failed"))).toContain("Stimmt die Adresse");
  });
});
