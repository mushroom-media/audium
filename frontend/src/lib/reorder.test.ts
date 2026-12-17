import { describe, expect, it, vi } from "vitest";
import { reorderActions } from "./reorder";

const labels = (index: number, total: number) => reorderActions(index, total, () => {}).map((a) => a.label);

describe("reorderActions", () => {
  it("offers all four moves in the middle of a list", () => {
    expect(labels(2, 5)).toEqual(["Nach oben", "Nach unten", "An den Anfang", "Ans Ende"]);
  });

  it("leaves out what would change nothing", () => {
    expect(labels(0, 5)).toEqual(["Nach unten", "Ans Ende"]);
    expect(labels(4, 5)).toEqual(["Nach oben", "An den Anfang"]);
    expect(labels(0, 1)).toEqual([]);
  });

  it("moves to the neighbour, the start and the end", () => {
    const run = vi.fn();
    for (const a of reorderActions(2, 5, run)) a.run();
    expect(run.mock.calls.map((c) => c[0])).toEqual([1, 3, 0, 4]);
  });
});
