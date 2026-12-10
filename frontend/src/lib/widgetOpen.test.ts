import { describe, expect, it } from "vitest";
import { widgetStep } from "./widgetOpen";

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
