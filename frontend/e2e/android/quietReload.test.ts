import { describe, expect, it, vi } from "vitest";
import { reloadIfQuiet, type Tracked } from "./quietReload";

function page(pending: number[] | null) {
  const sent: string[] = [];
  const reload = vi.fn();
  const w = {
    ipc: { postMessage: (m: string) => void sent.push(m) },
    location: { reload },
    e2ePending: pending ? new Set(pending) : undefined,
  } as unknown as Tracked;
  return { w, sent, reload };
}

describe("reloadIfQuiet", () => {
  it("waits while a command waits for its answer", () => {
    const { w, sent, reload } = page([7]);
    expect(reloadIfQuiet(w)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    w.ipc.postMessage("still sent");
    expect(sent).toEqual(["still sent"]);
  });

  it("reloads a quiet page and lets nothing more leave it", () => {
    const { w, sent, reload } = page([]);
    expect(reloadIfQuiet(w)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
    w.ipc.postMessage("after the reload began");
    expect(sent).toEqual([]);
  });

  it("leaves the new page alone", () => {
    const { w, reload } = page(null);
    expect(reloadIfQuiet(w)).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it("fails if the channel cannot be replaced, rather than reload with it open", () => {
    const { w, reload } = page([]);
    Object.defineProperty(w.ipc, "postMessage", { value: w.ipc.postMessage, writable: false });
    // Module code is strict: the assignment itself throws here; in the page's sloppy code it
    // does nothing, and the check after it throws.
    expect(() => reloadIfQuiet(w)).toThrow();
    expect(reload).not.toHaveBeenCalled();
  });
});
