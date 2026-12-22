// "New playlist": the way to import a playlist from a file is offered where the user may create
// one, and not when a playlist is edited.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const allowed = vi.hoisted(() => ({ on: true }));
vi.mock("../source.svelte", async (original) => ({ ...(await original<typeof import("../source.svelte")>()), can: () => allowed.on }));

const { default: NewPlaylist } = await import("./NewPlaylist.svelte");
const html = (props: Record<string, unknown> = {}) => render(NewPlaylist, { props: { ondone: () => {}, ...props } }).body;

describe("NewPlaylist", () => {
  it("offers the import from a file and says a file can be dropped on the dialog", () => {
    allowed.on = true;
    const body = html();
    expect(body).toContain("Aus Datei importieren");
    expect(body).toContain("Oder ziehe eine Datei (M3U8, CSV, XSPF) hierher.");
    expect(body).not.toContain("Playlist importieren"); // the import dialog itself is closed
  });

  it("has no import where the user may not create playlists", () => {
    allowed.on = false;
    expect(html()).not.toContain("Aus Datei importieren");
  });
});
