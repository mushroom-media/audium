// What the artist picture dialog does: loads the state, uploads, removes after asking, searches again.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, addEventListener: () => {} });

const { get, shrink, upload, remove, again, confirm } = vi.hoisted(() => ({
  get: vi.fn(),
  shrink: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  again: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("./api", () => ({ get }));
vi.mock("./shrinkImage", () => ({ shrinkImage: shrink }));
vi.mock("./artistImage", () => ({ uploadArtistImage: upload, removeArtistImage: remove, searchArtistImageAgain: again }));
vi.mock("./ui.svelte", () => ({ confirmDialog: confirm }));

const { ArtistImageDialog } = await import("./artistImageDialog.svelte");

const state = (more = {}) => ({ cover: null, source: null, locked: false, status: null, reason: null, credit: null, search_on: true, ...more });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  for (const f of [get, shrink, upload, remove, again, confirm]) f.mockReset();
});

describe("artist picture dialog", () => {
  it("loads where the picture comes from", async () => {
    get.mockResolvedValue(state({ source: "upload" }));
    const d = new ArtistImageDialog(7, "Band");
    expect(get).toHaveBeenCalledWith("/artists/7/image");
    expect(d.current).toBeNull();
    await settled();
    expect(d.current?.source).toBe("upload");
    expect(d.failed).toBe(false);
  });

  it("says when it cannot be loaded", async () => {
    get.mockRejectedValue(new Error("offline"));
    const d = new ArtistImageDialog(7, "Band");
    await settled();
    expect(d.failed).toBe(true);
    expect(d.current).toBeNull();
  });

  it("uploads the chosen file scaled down and shows the new state", async () => {
    get.mockResolvedValue(state());
    const d = new ArtistImageDialog(7, "Band");
    await settled();
    const file = new File(["x"], "a.png");
    const small = new Blob(["y"]);
    shrink.mockResolvedValue(small);
    upload.mockResolvedValue(state({ source: "upload" }));
    await d.upload(file);
    expect(shrink).toHaveBeenCalledWith(file);
    expect(upload).toHaveBeenCalledWith(7, small);
    expect(d.current?.source).toBe("upload");
    expect(d.busy).toBe(false);
  });

  it("keeps what it shows when a change fails", async () => {
    get.mockResolvedValue(state({ source: "wikimedia" }));
    const d = new ArtistImageDialog(7, "Band");
    await settled();
    shrink.mockResolvedValue(new Blob());
    upload.mockResolvedValue(null);
    await d.upload(new File(["x"], "a.png"));
    expect(d.current?.source).toBe("wikimedia");
    expect(d.busy).toBe(false);
  });

  it("removes only after the admin said yes", async () => {
    get.mockResolvedValue(state({ source: "wikimedia" }));
    const d = new ArtistImageDialog(7, "Band");
    await settled();
    confirm.mockResolvedValueOnce(false);
    await d.remove();
    expect(remove).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][1]).toContain("Das Bild von Band wird entfernt");
    confirm.mockResolvedValueOnce(true);
    remove.mockResolvedValue(state({ locked: true }));
    await d.remove();
    expect(remove).toHaveBeenCalledWith(7);
    expect(d.current?.locked).toBe(true);
  });

  it("searches again after a removal", async () => {
    get.mockResolvedValue(state({ locked: true }));
    const d = new ArtistImageDialog(7, "Band");
    await settled();
    again.mockResolvedValue(state());
    await d.searchAgain();
    expect(again).toHaveBeenCalledWith(7);
    expect(d.current?.locked).toBe(false);
  });
});
