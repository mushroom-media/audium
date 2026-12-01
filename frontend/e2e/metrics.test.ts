import { afterEach, describe, expect, it } from "vitest";
import { domNodes } from "./metrics";

const tags = (n: number) => ({ getElementsByTagName: () => ({ length: n }) });

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
});

describe("domNodes", () => {
  it("counts the elements of the page's content, not those in <head>", async () => {
    // 40 elements in all, 15 of them in <head> (meta, the <link>s of lazily loaded pages).
    (globalThis as { document?: unknown }).document = { ...tags(40), body: tags(25) };
    const page = { evaluate: async (fn: () => number) => fn() } as never;
    expect(await domNodes(page)).toBe(25);
  });
});
