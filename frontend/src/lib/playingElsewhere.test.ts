import { describe, expect, it } from "vitest";
import { pick, type Elsewhere, type ElsewhereDevice } from "./playingElsewhere";

const dev = (id: string, playing: boolean, online = true): ElsewhereDevice => ({ id, online, status: { playing } });

describe("playing elsewhere", () => {
  it("points out another device that plays, not this one", () => {
    const seen: Elsewhere = new Map();
    const list = [dev("me", false), dev("pc", true), dev("tv", false)];
    expect(pick(seen, list, "me", false)?.id).toBe("pc");
    expect(pick(seen, [dev("me", true)], "me", false)).toBeNull();
  });

  it("shows nothing while this device plays itself", () => {
    const seen: Elsewhere = new Map();
    expect(pick(seen, [dev("me", true), dev("pc", true)], "me", true)).toBeNull();
  });

  it("takes the device that started last", () => {
    const seen: Elsewhere = new Map();
    pick(seen, [dev("pc", true)], "me", false);
    expect(pick(seen, [dev("pc", true), dev("phone", true)], "me", false)?.id).toBe("phone");
    // the order of the list does not matter
    expect(pick(seen, [dev("phone", true), dev("pc", true)], "me", false)?.id).toBe("phone");
    // phone stops: back to the pc
    expect(pick(seen, [dev("pc", true), dev("phone", false)], "me", false)?.id).toBe("pc");
  });

  it("× hides it for this playback; the next start shows it again", () => {
    const seen: Elsewhere = new Map();
    const on = [dev("pc", true)];
    pick(seen, on, "me", false);
    seen.set("pc", false); // ×, as RemoteStrip does it
    expect(pick(seen, on, "me", false)).toBeNull(); // still the same playback
    expect(pick(seen, [dev("pc", false)], "me", false)).toBeNull(); // it stopped …
    expect(pick(seen, on, "me", false)?.id).toBe("pc"); // … and starts again
  });

  it("× on one device shows the other one that plays", () => {
    const seen: Elsewhere = new Map();
    const list = [dev("pc", true), dev("phone", true)];
    pick(seen, [dev("pc", true)], "me", false);
    pick(seen, list, "me", false);
    seen.set("phone", false);
    expect(pick(seen, list, "me", false)?.id).toBe("pc");
  });

  it("disappears when the device stops, goes offline or is gone", () => {
    for (const list of [[dev("pc", false)], [dev("pc", true, false)], []]) {
      const seen: Elsewhere = new Map();
      pick(seen, [dev("pc", true)], "me", false);
      expect(pick(seen, list, "me", false)).toBeNull();
      expect(seen.size).toBe(0);
    }
  });
});
