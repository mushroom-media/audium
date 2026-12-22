// The artist dialog is the one for the picture when asked for it, otherwise the info.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {} });

const { default: ArtistDialog } = await import("./ArtistDialog.svelte");
const html = (image: boolean) => render(ArtistDialog, { props: { artist: { id: 1, name: "Band", image }, onclose: () => {} } }).body;

describe("artist dialog", () => {
  it("shows the info, or with the flag the artist picture", () => {
    expect(html(false)).toContain("Info: Band");
    expect(html(true)).toContain("Künstlerbild: Band");
    expect(html(true)).not.toContain("Info: Band");
  });
});
