// "Exportieren": the file name the server gives, and the download with the login of the browser or app.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const { downloadName, exportAndSay, exportPlaylist } = await import("./playlistExport");

describe("downloadName", () => {
  it("takes the UTF-8 name, else the plain one, else the fallback", () => {
    expect(downloadName(`attachment; filename="Cafe.m3u8"; filename*=UTF-8''Caf%C3%A9.m3u8`, "x")).toBe("Café.m3u8");
    expect(downloadName(`attachment; filename="Cafe.m3u8"`, "x")).toBe("Cafe.m3u8");
    expect(downloadName(`attachment; filename*=UTF-8''%E0%A4%A`, "x")).toBe("x");
    expect(downloadName(null, "playlist.csv")).toBe("playlist.csv");
  });
});

describe("exportPlaylist", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stub(response: Partial<Response>) {
    const link = { href: "", download: "", click: vi.fn() };
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("document", { documentElement: {}, createElement: () => link, addEventListener: () => {} });
    vi.stubGlobal("location", { origin: "http://localhost" });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: vi.fn() });
    return { link, fetchMock };
  }

  it("fetches the file with the browser's login and hands it to the browser as a download", async () => {
    const { link, fetchMock } = stub({
      ok: true,
      headers: new Headers({ "Content-Disposition": `attachment; filename*=UTF-8''Mix.csv` }),
      blob: async () => new Blob(["x"]),
    });
    expect(await exportPlaylist(7, "csv")).toBe("Mix.csv");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/v1/playlists/7/export?format=csv");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers["X-Requested-With"]).toBe("audium");
    expect(link.download).toBe("Mix.csv");
    expect(link.click).toHaveBeenCalledOnce();
  });

  it("fails with the status when the server refuses", async () => {
    stub({ ok: false, status: 404 });
    await expect(exportPlaylist(7, "m3u8")).rejects.toThrow("404");
  });

  it("says how it went, for a toast", async () => {
    stub({ ok: true, headers: new Headers({ "Content-Disposition": `attachment; filename*=UTF-8''Mix.csv` }), blob: async () => new Blob(["x"]) });
    expect(await exportAndSay(7, "csv")).toContain("Mix.csv");
    stub({ ok: false, status: 500 });
    expect(await exportAndSay(7, "csv")).toBe("Der Export ist fehlgeschlagen.");
  });
});
