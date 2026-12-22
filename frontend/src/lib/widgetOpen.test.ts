import { describe, expect, it, vi } from "vitest";
import { followWidget, widgetMove, widgetSource, widgetStep } from "./widgetOpen";

describe("widgetStep", () => {
  it("opens Now Playing over whatever page is in view", () => {
    expect(widgetStep("nowPlaying", "/")).toEqual({ nowPlaying: true });
    expect(widgetStep("nowPlaying", "/artists/2")).toEqual({ nowPlaying: true });
  });

  it("goes to another page", () => {
    expect(widgetStep("/", "/artists/2")).toEqual({ navigate: "/" });
    expect(widgetStep("/albums/5", "/")).toEqual({ navigate: "/albums/5" });
  });

  it("leaves a page already in view as it is (no second entry to go back through)", () => {
    expect(widgetStep("/", "/")).toBeNull();
    expect(widgetStep("/albums/5", "/albums/5")).toBeNull();
  });
});

describe("widgetSource", () => {
  it("takes the source an album widget names off the path", () => {
    expect(widgetSource("/albums/5?source=device")).toEqual({ path: "/albums/5", source: "local" });
    expect(widgetSource("/albums/5?source=server")).toEqual({ path: "/albums/5", source: "server" });
  });

  it("leaves any other part of the query where it is", () => {
    expect(widgetSource("/albums/5?tab=info&source=device")).toEqual({ path: "/albums/5?tab=info", source: "local" });
  });

  it("knows no source for the other places a widget opens, or one it does not know", () => {
    expect(widgetSource("/")).toEqual({ path: "/", source: null });
    expect(widgetSource("nowPlaying")).toEqual({ path: "nowPlaying", source: null });
    expect(widgetSource("/albums/5")).toEqual({ path: "/albums/5", source: null });
    expect(widgetSource("/albums/5?source=cloud")).toEqual({ path: "/albums/5", source: null });
  });
});

describe("widgetMove", () => {
  it("switches to the source an album belongs to when the app plays from the other", () => {
    expect(widgetMove("/albums/5?source=device", "/", "server")).toEqual({ switchTo: "local", path: "/albums/5" });
    expect(widgetMove("/albums/5?source=server", "/", "local")).toEqual({ switchTo: "server", path: "/albums/5" });
  });

  it("just goes there when the source is the one in use, or none is named", () => {
    expect(widgetMove("/albums/5?source=device", "/", "local")).toEqual({ navigate: "/albums/5" });
    expect(widgetMove("/albums/5?source=server", "/albums/5", "server")).toBeNull();
    expect(widgetMove("nowPlaying", "/", "local")).toEqual({ nowPlaying: true });
    expect(widgetMove("/", "/artists/2", "server")).toEqual({ navigate: "/" });
  });
});

describe("followWidget", () => {
  const doors = () => ({ switchTo: vi.fn((_s: string, reload: () => void) => reload()), nowPlaying: vi.fn(), navigate: vi.fn(), reload: vi.fn() });

  it("switches the source, then loads the app at the album", () => {
    const d = doors();
    followWidget({ switchTo: "local", path: "/albums/5" }, d);
    expect(d.switchTo).toHaveBeenCalledWith("local", expect.any(Function));
    expect(d.reload).toHaveBeenCalledWith("/albums/5");
  });

  it("opens Now Playing, goes to a page, or does nothing", () => {
    const d = doors();
    followWidget({ nowPlaying: true }, d);
    followWidget({ navigate: "/albums/5" }, d);
    followWidget(null, d);
    expect(d.nowPlaying).toHaveBeenCalledOnce();
    expect(d.navigate).toHaveBeenCalledOnce();
    expect(d.navigate).toHaveBeenCalledWith("/albums/5");
    expect(d.switchTo).not.toHaveBeenCalled();
  });
});
