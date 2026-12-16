// What screen readers hear about a search and a library filter (role="status"). The pages are
// rendered with what the history entry kept, as when going back to them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });

const { route, kept } = vi.hoisted(() => ({ route: { name: "search", query: new URLSearchParams() }, kept: new Map<string, unknown>() }));

vi.mock("../lib/router.svelte", () => ({
  router: { route },
  recallEntry: (id: string) => kept.get(id),
  rememberEntry: (id: string, value: unknown) => kept.set(id, value),
  href: (path: string) => path,
  navigate: () => {},
  recallScroll: () => 0,
  rememberScroll: () => {},
}));

const { default: Search } = await import("./Search.svelte");
const { default: Library } = await import("./Library.svelte");

const status = (html: string) => /role="status"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1].replace(/<!--[\s\S]*?-->/g, "");

beforeEach(() => kept.clear());

describe("search", () => {
  const artist = (id: number) => ({ id, name: `Heavy ${id}`, cover: null });
  const search = (q: string, artists: number) => {
    route.query = new URLSearchParams({ q });
    kept.set(`search:${q}`, { artists: Array.from({ length: artists }, (_, i) => artist(i)), albums: [], tracks: [] });
    return status(render(Search).body);
  };

  it("says how many hits there are", () => {
    expect(search("Heavy", 1)).toBe("1 Treffer");
    expect(search("Heav", 3)).toBe("3 Treffer");
  });

  it("says that nothing was found", () => {
    expect(search("zzz", 0)).toBe("Nichts gefunden.");
  });

  it("is silent without a query or before the answer", () => {
    route.query = new URLSearchParams({ q: "Heavy" });
    expect(status(render(Search).body)).toBe("");
    expect(search("H", 2)).toBe("");
  });
});

describe("library filter", () => {
  const library = (q: string, total: number | null) => {
    route.query = new URLSearchParams({ tab: "tracks", q });
    const list = { total, refresh: () => {}, ensure: () => {}, get: () => undefined };
    kept.set(`library:tracks:title:${q.length >= 2 ? q : ""}`, list);
    return status(render(Library).body);
  };

  it("says how many titles are left, or that there are none", () => {
    expect(library("Heavy", 12)).toBe("12 Titel");
    expect(library("zzz", 0)).toBe("Keine Titel für „zzz“.");
  });

  it("is silent without a filter or before the answer", () => {
    expect(library("", 12)).toBe("");
    expect(library("Heavy", null)).toBe("");
  });
});
