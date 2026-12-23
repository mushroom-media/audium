// The first-run dialog renders (its script runs: the folder choices start empty).
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: Setup } = await import("./Setup.svelte");

describe("Einrichtung", () => {
  it("renders", () => {
    expect(render(Setup).body).toContain("Schritte der Einrichtung");
  });
});
