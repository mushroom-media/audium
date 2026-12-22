// The line about the popularity of tracks under the source "Ähnliche Künstler", in both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: PopularityLine } = await import("./PopularityLine.svelte");
const { setLanguage } = await import("../../lib/i18n.svelte");

// Without the comment markers Svelte puts between the parts of a text.
const html = (known: number, pending: number) =>
  render(PopularityLine, { props: { known, pending } }).body.replace(/<!--.*?-->/g, "");

afterEach(() => setLanguage("de"));

describe("popularity line", () => {
  it("says how many percent of the tracks are known, and what is left to ask", () => {
    expect(html(82, 0)).toContain("Beliebtheit für 82 % der Titel bekannt.");
    expect(html(82, 0)).not.toContain("abgefragt");
    expect(html(40, 3)).toContain("Beliebtheit für 40 % der Titel bekannt, 3 Titel noch nicht abgefragt.");
  });

  it("is translated", () => {
    setLanguage("en");
    expect(html(40, 3)).toContain("Popularity known for 40 % of the tracks, 3 tracks not asked yet.");
  });
});
