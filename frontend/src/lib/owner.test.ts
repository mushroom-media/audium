import { describe, expect, it, vi } from "vitest";
vi.stubGlobal("document", { documentElement: { lang: "" } });
const { setLanguage } = await import("./i18n.svelte");
const { byAudium, byLine, subLine } = await import("./owner");

const own = { role: "owner", owner: { display_name: "Jesse" } };
const shared = { role: "viewer", owner: { display_name: "Anna" } };

describe("who a playlist is by", () => {
  it("says it in German", () => {
    setLanguage("de");
    expect(byLine(own)).toBe("von dir");
    expect(byLine(shared)).toBe("von Anna");
    expect(byAudium()).toBe("von audium");
    expect(subLine(byAudium(), 50)).toBe("von audium · 50 Titel");
  });

  it("says audium for the Rewind and the Mix der Woche, though they are one's own rows", () => {
    setLanguage("de");
    expect(byLine({ ...own, kind: "weekly_mix" })).toBe("von audium");
    expect(byLine({ ...own, kind: "rewind" })).toBe("von audium");
    expect(byLine({ ...own, kind: "manual" })).toBe("von dir");
  });

  it("and in English, without translating audium", () => {
    setLanguage("en");
    expect(byLine(own)).toBe("by you");
    expect(byLine(shared)).toBe("by Anna");
    expect(byAudium()).toBe("by audium");
    expect(subLine(byAudium(), 1)).toBe("by audium · 1 track");
    setLanguage("de");
  });
});
