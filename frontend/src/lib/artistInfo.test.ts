// The texts of the info dialog of an artist, and saving the country by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, addEventListener: () => {} });

const { put } = vi.hoisted(() => ({ put: vi.fn() }));
vi.mock("./api", () => ({
  put,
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

const { countrySource, noCountryHint, saveCountry } = await import("./artistInfo");
const { setLanguage } = await import("./i18n.svelte");
const { ui } = await import("./ui.svelte");
const { ApiError } = await import("./api");

beforeEach(() => {
  put.mockReset();
  ui.toast = null;
  ui.artistChanged = 0;
});
afterEach(() => setLanguage("de"));

describe("where the country comes from", () => {
  it("says by hand or MusicBrainz, in both languages", () => {
    expect(countrySource({ country_source: "manual" })).toBe("von Hand gesetzt");
    expect(countrySource({ country_source: "musicbrainz" })).toBe("laut MusicBrainz");
    expect(countrySource({ country_source: "listenbrainz" })).toBe("laut ListenBrainz");
    setLanguage("en");
    expect(countrySource({ country_source: "manual" })).toBe("set by hand");
    expect(countrySource({ country_source: "musicbrainz" })).toBe("according to MusicBrainz");
    expect(countrySource({ country_source: "listenbrainz" })).toBe("according to ListenBrainz");
  });
});

describe("why there is no country", () => {
  it("names the reason for each case and what can be done", () => {
    expect(noCountryHint({ lookup: "off" }, true)).toContain("ausgeschaltet");
    expect(noCountryHint({ lookup: "waiting" }, true)).toContain("noch nicht");
    expect(noCountryHint({ lookup: "no_mbid" }, true)).toContain("keine MusicBrainz-ID in den Tags");
    expect(noCountryHint({ lookup: "ok" }, true)).toContain("kein Land");
    expect(noCountryHint({ lookup: "error" }, true)).toContain("fehlgeschlagen");
  });

  it("tells an admin to set it, anybody else to ask one", () => {
    expect(noCountryHint({ lookup: "ok" }, true)).toMatch(/Du kannst das Land von Hand setzen\.$/);
    expect(noCountryHint({ lookup: "ok" }, false)).toMatch(/Ein Admin kann das Land von Hand setzen\.$/);
  });

  it("says it in English too", () => {
    setLanguage("en");
    expect(noCountryHint({ lookup: "no_mbid" }, false)).toBe(
      "There is no MusicBrainz ID in the tags and no sure match at MusicBrainz. An admin can set the country by hand.",
    );
  });
});

describe("saveCountry", () => {
  it("sends the code, tells the page to load again and says so", async () => {
    put.mockResolvedValue({});
    expect(await saveCountry(7, "SE")).toBe(true);
    expect(put).toHaveBeenCalledWith("/artists/7/country", { country: "SE" });
    expect(ui.artistChanged).toBe(1);
    expect(ui.toast?.text).toBe("Land gespeichert");
  });

  it("takes the country set by hand back with null", async () => {
    put.mockResolvedValue({});
    expect(await saveCountry(7, null)).toBe(true);
    expect(put).toHaveBeenCalledWith("/artists/7/country", { country: null });
    expect(ui.toast?.text).toBe("Von Hand gesetztes Land entfernt");
  });

  it("says what went wrong and changes nothing", async () => {
    put.mockRejectedValueOnce(new ApiError(404, "not_found", "artist not found"));
    expect(await saveCountry(7, "SE")).toBe(false);
    expect(ui.toast?.text).toBe("artist not found");
    put.mockRejectedValueOnce(new Error("offline"));
    expect(await saveCountry(7, "SE")).toBe(false);
    expect(ui.toast?.text).toBe("Fehlgeschlagen");
    expect(ui.artistChanged).toBe(0);
  });
});
