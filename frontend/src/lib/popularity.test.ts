import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { popularityLine } = await import("./popularity");
const { setLanguage } = await import("./i18n.svelte");

afterEach(() => setLanguage("de"));

describe("popularityLine", () => {
  it("says how many percent of the tracks are known", () => {
    expect(popularityLine(82, 0)).toBe("Beliebtheit für 82 % der Titel bekannt.");
  });

  it("adds what is still to ask", () => {
    expect(popularityLine(40, 3)).toBe("Beliebtheit für 40 % der Titel bekannt, 3 Titel noch nicht abgefragt.");
  });

  it("keeps the percent between 0 and 100", () => {
    expect(popularityLine(-5, 0)).toContain("für 0 %");
    expect(popularityLine(140.4, 0)).toContain("für 100 %");
  });

  it("is translated", () => {
    setLanguage("en");
    expect(popularityLine(40, 3)).toBe("Popularity known for 40 % of the tracks, 3 tracks not asked yet.");
  });
});
