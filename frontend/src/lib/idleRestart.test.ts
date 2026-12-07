import { describe, expect, it } from "vitest";
import { IDLE_MS, restartNow, saveRestore, takeRestore, type IdleState } from "./idleRestart";

const idle: IdleState = { updateReady: true, playing: false, focused: false, dialogOpen: false, typing: false, idleMs: IDLE_MS };

describe("restarting for an update while the app is not used", () => {
  it("happens when an update is ready and the app has been left alone for half an hour", () => {
    expect(restartNow(idle)).toBe(true);
    expect(restartNow({ ...idle, idleMs: IDLE_MS * 10 })).toBe(true);
  });

  it("never happens while the app is in use", () => {
    expect(restartNow({ ...idle, updateReady: false })).toBe(false);
    expect(restartNow({ ...idle, playing: true })).toBe(false);
    expect(restartNow({ ...idle, focused: true })).toBe(false);
    expect(restartNow({ ...idle, dialogOpen: true })).toBe(false);
    expect(restartNow({ ...idle, typing: true })).toBe(false);
    expect(restartNow({ ...idle, idleMs: IDLE_MS - 1 })).toBe(false);
  });
});

describe("the place the app comes back to", () => {
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it("is read once", () => {
    const s = storage();
    saveRestore({ path: "/albums/5", nowPlaying: true, queueOpen: false }, s);
    expect(takeRestore(s)).toEqual({ path: "/albums/5", nowPlaying: true, queueOpen: false });
    expect(takeRestore(s)).toBeNull();
  });

  it("is ignored when broken or not a path of the app", () => {
    const s = storage();
    s.setItem("audium.restoreAfterUpdate", "{broken");
    expect(takeRestore(s)).toBeNull();
    s.setItem("audium.restoreAfterUpdate", JSON.stringify({ path: "https://evil.example" }));
    expect(takeRestore(s)).toBeNull();
  });
});
