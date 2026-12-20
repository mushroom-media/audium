// The artist picture dialog's texts, and what an admin can do with a picture.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, addEventListener: () => {} });

const { post, del } = vi.hoisted(() => ({ post: vi.fn(), del: vi.fn() }));
vi.mock("./api", () => ({
  post,
  del,
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

const { lookupHint, removeArtistImage, searchArtistImageAgain, sourceText, uploadArtistImage } = await import("./artistImage");
const { setLanguage } = await import("./i18n.svelte");
const { ui } = await import("./ui.svelte");
const { ApiError } = await import("./api");

beforeEach(() => {
  post.mockReset();
  del.mockReset();
  ui.toast = null;
  ui.artistChanged = 0;
});
afterEach(() => setLanguage("de"));

const none = { source: null, locked: false, status: null, reason: null, search_on: true } as const;

describe("where the picture comes from", () => {
  it("names each source, and that a removed one is not looked up", () => {
    expect(sourceText({ source: "upload", locked: false })).toContain("hochgeladen");
    expect(sourceText({ source: "folder", locked: false })).toContain("artist.jpg");
    expect(sourceText({ source: "wikimedia", locked: false })).toContain("Wikimedia Commons");
    expect(sourceText({ source: null, locked: false })).toContain("Cover des neuesten Albums");
    expect(sourceText({ source: "wikimedia", locked: true })).toContain("kein Bild mehr gesucht");
  });

  it("says it in English too", () => {
    setLanguage("en");
    expect(sourceText({ source: "upload", locked: false })).toBe("A picture an admin uploaded.");
    expect(lookupHint({ ...none, status: "none", reason: "no_image" })).toBe("Wikidata has no picture for this artist.");
  });
});

describe("why there is no picture", () => {
  it("says nothing when there is one or it was removed", () => {
    expect(lookupHint({ ...none, source: "upload" })).toBe("");
    expect(lookupHint({ ...none, locked: true })).toBe("");
  });

  it("names the reason of each case", () => {
    expect(lookupHint({ ...none, search_on: false })).toContain("ausgeschaltet");
    expect(lookupHint(none)).toContain("noch nicht gesucht");
    expect(lookupHint({ ...none, status: "error" })).toContain("fehlgeschlagen");
    expect(lookupHint({ ...none, status: "none", reason: "no_mbid" })).toContain("nicht sicher bestimmt");
    expect(lookupHint({ ...none, status: "none", reason: "no_wikidata" })).toContain("Wikidata-Eintrag");
    expect(lookupHint({ ...none, status: "none", reason: "no_image" })).toContain("kein Bild");
    expect(lookupHint({ ...none, status: "none", reason: "unusable" })).toContain("Lizenz");
  });
});

describe("changing the picture", () => {
  it("uploads the image, makes the artist page load again and says so", async () => {
    const image = new Blob(["x"]);
    post.mockResolvedValue({ source: "upload" });
    expect(await uploadArtistImage(7, image)).toEqual({ source: "upload" });
    expect(post).toHaveBeenCalledWith("/artists/7/image", image);
    expect(ui.artistChanged).toBe(1);
    expect(ui.toast?.text).toBe("Künstlerbild gespeichert");
  });

  it("removes it, and searches again", async () => {
    del.mockResolvedValue({ locked: true });
    expect(await removeArtistImage(7)).toEqual({ locked: true });
    expect(del).toHaveBeenCalledWith("/artists/7/image");
    expect(ui.toast?.text).toBe("Künstlerbild entfernt");
    post.mockResolvedValue({ locked: false });
    expect(await searchArtistImageAgain(7)).toEqual({ locked: false });
    expect(post).toHaveBeenCalledWith("/artists/7/image/search");
    expect(ui.artistChanged).toBe(2);
  });

  it("says what went wrong and changes nothing", async () => {
    post.mockRejectedValueOnce(new ApiError(400, "bad_request", "the picture must be a JPEG, PNG or WebP image"));
    expect(await uploadArtistImage(7, new Blob())).toBeNull();
    expect(ui.toast?.text).toBe("the picture must be a JPEG, PNG or WebP image");
    del.mockRejectedValueOnce(new Error("offline"));
    expect(await removeArtistImage(7)).toBeNull();
    expect(ui.toast?.text).toBe("Fehlgeschlagen");
    expect(ui.artistChanged).toBe(0);
  });
});
