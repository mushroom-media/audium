import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_UPLOAD_PX, shrinkImage } from "./shrinkImage";

const file = (size: number) => new File([new Uint8Array(size)], "cover.png", { type: "image/png" });

/** A canvas that records its size and hands out a fixed JPEG. */
function fakeCanvas() {
  const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: vi.fn() }),
    toBlob: (done: (b: Blob | null) => void, type: string) => done(type === "image/jpeg" ? jpeg : null),
  };
  vi.stubGlobal("document", { createElement: () => canvas });
  return { canvas, jpeg };
}

describe("shrinkImage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("scales a large photo down to the longest side MAX_UPLOAD_PX, as a JPEG", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000 }));
    const { canvas, jpeg } = fakeCanvas();
    expect(await shrinkImage(file(10))).toBe(jpeg);
    expect([canvas.width, canvas.height]).toEqual([MAX_UPLOAD_PX, 900]);
  });

  it("sends a small image as it is", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 600, height: 600 }));
    const f = file(10);
    expect(await shrinkImage(f)).toBe(f);
  });

  it("re-encodes a small image that is a large file", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 600, height: 600 }));
    const { canvas, jpeg } = fakeCanvas();
    expect(await shrinkImage(file(2_000_000))).toBe(jpeg);
    expect([canvas.width, canvas.height]).toEqual([600, 600]);
  });

  it("leaves an image the browser cannot read to the server", async () => {
    vi.stubGlobal("createImageBitmap", async () => {
      throw new DOMException("unsupported", "InvalidStateError");
    });
    const f = file(10);
    expect(await shrinkImage(f)).toBe(f);
  });
});
