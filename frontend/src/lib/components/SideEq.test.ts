// The sidebar's "plays" mark: bars plus a text for screen readers for the list that plays, a still
// version when paused, nothing for other sources and after a playback error; both languages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", {
  documentElement: {},
  createElement: () => ({ canPlayType: () => "", addEventListener: () => {}, pause: () => {}, load: () => {} }),
});

const { default: SideEq } = await import("./SideEq.svelte");
const { player } = await import("../player.svelte");
const { setLanguage } = await import("../i18n.svelte");

const html = (ref = "playlist:7") => render(SideEq, { props: { ref } }).body;
const set = (ref: string | undefined, playing: boolean, error: string | null = null) => {
  player.source = ref ? { kind: "Playlist", name: "x", path: "/", ref } : null;
  player.playing = playing;
  player.error = error;
};

afterEach(() => {
  set(undefined, false);
  setLanguage("de");
});

describe("SideEq", () => {
  it("marks the list that plays, with a text for screen readers", () => {
    set("playlist:7", true);
    const body = html();
    expect(body).toContain("pl-eq");
    expect(body).not.toContain("still");
    expect(body).toContain(">spielt gerade<");
  });

  it("shows the bars still when paused and says so", () => {
    set("playlist:7", false);
    const body = html();
    expect(body).toContain("still");
    expect(body).toContain(">pausiert<");
  });

  it("shows nothing for another source", () => {
    set("album:3", true);
    expect(html()).not.toContain("pl-eq");
  });

  it("does not say it plays after a playback error", () => {
    set("playlist:7", false, "Wiedergabe fehlgeschlagen.");
    expect(html()).not.toContain("pl-eq");
  });

  it("speaks English", () => {
    setLanguage("en");
    set("favorites", true);
    expect(html("favorites")).toContain(">playing<");
  });
});
