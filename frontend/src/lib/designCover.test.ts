import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Playlist } from "./api";

const calls = vi.hoisted(() => ({ put: vi.fn(), post: vi.fn() }));
vi.mock("./api", () => ({ put: calls.put, post: calls.post }));
const image = new Blob(["jpeg"], { type: "image/jpeg" });
const draw = vi.fn(async () => image);

const { backfillDesign, chooseDesign } = await import("./designCover");

const own = { id: 7, role: "owner", cover: null, cover_preset: 4 } as Playlist;

beforeEach(() => {
  calls.put.mockReset().mockResolvedValue({ id: 7 });
  calls.post.mockReset().mockResolvedValue({ id: 7 });
});

describe("chooseDesign", () => {
  it("sends the drawn image with the design's number to a server", async () => {
    await chooseDesign(7, 12, image);
    expect(calls.post).toHaveBeenCalledWith("/playlists/7/cover?preset=12", image);
    expect(calls.put).not.toHaveBeenCalled();
  });

  it("keeps only the number on the device", async () => {
    await chooseDesign(7, 12, null);
    expect(calls.put).toHaveBeenCalledWith("/playlists/7/cover", { preset: 12 });
    expect(calls.post).not.toHaveBeenCalled();
  });
});

describe("backfillDesign", () => {
  it("sends the image of an older design of the owner", async () => {
    const shown = vi.fn();
    await backfillDesign(own, false, false, draw, shown);
    expect(draw).toHaveBeenCalledWith(4);
    expect(calls.post).toHaveBeenCalledWith("/playlists/7/cover?preset=4", image);
    expect(shown).toHaveBeenCalledWith({ id: 7 });
  });

  it("leaves everything else alone", async () => {
    const shown = vi.fn();
    for (const [p, device, demo] of [
      [{ ...own, role: "editor" }, false, false],
      [{ ...own, cover_preset: null }, false, false],
      [{ ...own, cover: "abc" }, false, false],
      [own, true, false],
      [own, false, true],
    ] as [Playlist, boolean, boolean][]) {
      await backfillDesign(p, device, demo, draw, shown);
    }
    expect(calls.post).not.toHaveBeenCalled();
    expect(shown).not.toHaveBeenCalled();
  });

  it("gives up quietly when the server refuses", async () => {
    calls.post.mockRejectedValue(new Error("offline"));
    const shown = vi.fn();
    await backfillDesign(own, false, false, draw, shown);
    expect(shown).not.toHaveBeenCalled();
  });
});
