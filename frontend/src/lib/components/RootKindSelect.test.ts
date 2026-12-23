import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import RootKindSelect from "./RootKindSelect.svelte";

const html = (value: "music" | "audiobook", label?: string) => render(RootKindSelect, { props: { value, onpick: () => {}, label } }).body;

describe("RootKindSelect", () => {
  it("is a labelled select with the folder's current choice selected", () => {
    const body = html("audiobook", "Inhalt von /music/books");
    expect(body).toContain("<select");
    expect(body).toContain('aria-label="Inhalt von /music/books"');
    expect(body).toMatch(/<option value="audiobook" selected/);
    expect(body).not.toMatch(/<option value="music" selected/);
  });

  it("offers music and audiobooks", () => {
    const body = html("music");
    expect(body).toContain("Musik");
    expect(body).toContain("Hörbücher");
    expect(body).toMatch(/<option value="music" selected/);
  });
});

describe("RootKindSelect with a caption", () => {
  it("is a label around the caption and the select", () => {
    const body = render(RootKindSelect, { props: { value: "music", onpick: () => {}, caption: "Dieser Ordner enthält" } }).body;
    expect(body).toMatch(/<label[^>]*><span>Dieser Ordner enthält<\/span>.*<select/);
  });
});
