import { beforeEach, describe, expect, it, vi } from "vitest";
import { readLast, writeLast } from "./lastKnown";

const store = new Map<string, string>();
const storage = {
  getItem: vi.fn((k: string) => store.get(k) ?? null),
  setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
};
vi.stubGlobal("localStorage", storage);

describe("lastKnown", () => {
  beforeEach(() => store.clear());

  it("gives back what was written", () => {
    writeLast("a", { n: 1, list: [1, 2] });
    expect(readLast("a")).toEqual({ n: 1, list: [1, 2] });
  });

  it("knows nothing of what was never written", () => {
    expect(readLast("none")).toBeNull();
  });

  it("treats unreadable content as unknown", () => {
    store.set("audium.last.bad", "{oops");
    expect(readLast("bad")).toBeNull();
  });

  it("survives a storage that refuses", () => {
    storage.setItem.mockImplementationOnce(() => {
      throw new Error("full");
    });
    expect(() => writeLast("a", 1)).not.toThrow();
    storage.getItem.mockImplementationOnce(() => {
      throw new Error("denied");
    });
    expect(readLast("a")).toBeNull();
  });
});
