import { afterEach, describe, expect, it, vi } from "vitest";
import { QUEUE_OVER_PAGE, queueMustClose } from "./queueOverlay";

const element = (keyboard: boolean) => ({ matches: (selector: string) => selector === ":focus-visible" && keyboard }) as unknown as EventTarget;
const windowIs = (narrow: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: narrow && query === QUEUE_OVER_PAGE }));

afterEach(() => vi.unstubAllGlobals());

describe("the queue over the page", () => {
  it("makes way for the keyboard focus in a narrow window", () => {
    windowIs(true);
    expect(queueMustClose(element(true))).toBe(true);
  });

  it("stays on a click, in a wide window and without a target", () => {
    windowIs(true);
    expect(queueMustClose(element(false))).toBe(false);
    expect(queueMustClose(null)).toBe(false);
    windowIs(false);
    expect(queueMustClose(element(true))).toBe(false);
  });

  it("stays where the window cannot be asked", () => {
    expect(queueMustClose(element(true))).toBe(false);
  });
});
