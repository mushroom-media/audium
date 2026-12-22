import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import Discover from "./Discover.svelte";

// The search field at the top is for phones (one tab for search and Entdecken): a link to the search,
// named "Suche" with the placeholder as its visible text.
describe("Discover", () => {
  it("starts with a link to the search", () => {
    const { body } = render(Discover);
    expect(body).toMatch(/<a class="search-entry[^"]*" href="[^"]*\/search"/);
    expect(body).toContain("Titel, Künstler, Alben");
    expect(body.indexOf("search-entry")).toBeLessThan(body.indexOf("<h1"));
  });
});
