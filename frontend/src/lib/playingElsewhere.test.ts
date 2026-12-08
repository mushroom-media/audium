import { describe, expect, it } from "vitest";
import { newElsewhere, observe, pick, type ElsewhereDevice } from "./playingElsewhere";

const dev = (id: string, playing: boolean, online = true): ElsewhereDevice => ({ id, online, status: { playing } });

describe("playing elsewhere", () => {
  it("points out another device that plays, not this one", () => {
    const seen = newElsewhere();
    const list = [dev("me", false), dev("pc", true), dev("tv", false)];
    observe(seen, list, "me", 1);
    expect(pick(seen, list, "me", false)?.id).toBe("pc");
    expect(pick(seen, [dev("me", true)], "me", false)).toBeNull();
  });

  it("shows nothing while this device plays itself", () => {
    const seen = newElsewhere();
    const list = [dev("me", true), dev("pc", true)];
    observe(seen, list, "me", 1);
    expect(pick(seen, list, "me", true)).toBeNull();
  });

  it("takes the device that started last", () => {
    const seen = newElsewhere();
    observe(seen, [dev("pc", true)], "me", 1);
    const list = [dev("pc", true), dev("phone", true)];
    observe(seen, list, "me", 2);
    expect(pick(seen, list, "me", false)?.id).toBe("phone");
    // phone stops: back to the pc
    const later = [dev("pc", true), dev("phone", false)];
    observe(seen, later, "me", 3);
    expect(pick(seen, later, "me", false)?.id).toBe("pc");
  });

  it("× hides it for this playback; the next start shows it again", () => {
    const seen = newElsewhere();
    const on = [dev("pc", true)];
    observe(seen, on, "me", 1);
    seen.dismissed.add("pc");
    expect(pick(seen, on, "me", false)).toBeNull();
    observe(seen, on, "me", 2); // still the same playback
    expect(pick(seen, on, "me", false)).toBeNull();
    observe(seen, [dev("pc", false)], "me", 3); // it stopped …
    observe(seen, on, "me", 4); // … and starts again
    expect(pick(seen, on, "me", false)?.id).toBe("pc");
  });

  it("disappears when the device stops, goes offline or is gone", () => {
    const seen = newElsewhere();
    observe(seen, [dev("pc", true)], "me", 1);
    for (const list of [[dev("pc", false)], [dev("pc", true, false)], []]) {
      observe(seen, list, "me", 2);
      expect(pick(seen, list, "me", false)).toBeNull();
      expect(seen.started.size).toBe(0);
    }
  });
});
