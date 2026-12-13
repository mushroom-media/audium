import { afterEach, describe, expect, it, vi } from "vitest";
import { COVER_PRESETS } from "./coverPresets";
import { PRESET_IMAGE_PX, presetDocument, presetImage } from "./presetImage";

/** An <img> that loads at once and remembers its source, and a canvas that hands out `blob`. */
function fakeBrowser(blob: Blob | null) {
  const images: { src: string }[] = [];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      constructor() {
        images.push(this);
      }
      decode = async () => {};
    },
  );
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toBlob: (done: (b: Blob | null) => void, type: string) => done(type === "image/jpeg" ? blob : null),
  };
  vi.stubGlobal("document", { createElement: () => canvas });
  return { images, canvas, drawImage };
}

describe("presetImage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("makes a standalone SVG document of every design", () => {
    for (let n = 1; n <= COVER_PRESETS.length; n++) {
      const doc = presetDocument(n)!;
      expect(doc.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"')).toBe(true);
      expect(doc).toContain(`width="${PRESET_IMAGE_PX}" height="${PRESET_IMAGE_PX}"`);
    }
    expect(presetDocument(0)).toBeNull();
    expect(presetDocument(COVER_PRESETS.length + 1)).toBeNull();
  });

  it("draws the design into a square JPEG the server can keep", async () => {
    const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });
    const { images, canvas, drawImage } = fakeBrowser(jpeg);
    expect(await presetImage(3)).toBe(jpeg);
    expect([canvas.width, canvas.height]).toEqual([PRESET_IMAGE_PX, PRESET_IMAGE_PX]);
    expect(drawImage).toHaveBeenCalledWith(images[0], 0, 0, PRESET_IMAGE_PX, PRESET_IMAGE_PX);
    expect(images[0].src.startsWith("data:image/svg+xml;charset=utf-8,%3Csvg")).toBe(true);
  });

  it("draws it smaller when asked", async () => {
    const { images, canvas, drawImage } = fakeBrowser(new Blob(["jpeg"], { type: "image/jpeg" }));
    await presetImage(3, 256);
    expect([canvas.width, canvas.height]).toEqual([256, 256]);
    expect(drawImage).toHaveBeenCalledWith(images[0], 0, 0, 256, 256);
    expect(decodeURIComponent(images[0].src)).toContain('width="256" height="256"');
  });

  it("fails when the browser cannot draw it or the design is unknown", async () => {
    fakeBrowser(null);
    await expect(presetImage(3)).rejects.toThrow("could not be drawn");
    await expect(presetImage(99)).rejects.toThrow("unknown cover design");
  });
});
