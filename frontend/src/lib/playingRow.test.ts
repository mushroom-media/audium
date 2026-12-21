import { describe, expect, it } from "vitest";
import { listState, rowPlaying, type PlayingNow } from "./playingRow";

const fromPlaylist: PlayingNow = { current: { id: 5 }, sourceRef: "playlist:7", index: 2 };

describe("which row shows that it plays", () => {
  it("animates the row in the list the queue was started from", () => {
    expect(rowPlaying(fromPlaylist, 5, "playlist:7", 2)).toBe("here");
  });

  it("only highlights the number in another list with the same track", () => {
    expect(rowPlaying(fromPlaylist, 5, "album:3", 0)).toBe("elsewhere");
    expect(rowPlaying(fromPlaylist, 5, "playlist:8", 2)).toBe("elsewhere");
  });

  it("only highlights the number in views without a source of their own", () => {
    expect(rowPlaying(fromPlaylist, 5)).toBe("elsewhere");
  });

  it("animates only the entry that plays when a playlist holds the track twice", () => {
    expect(rowPlaying(fromPlaylist, 5, "playlist:7", 2)).toBe("here");
    expect(rowPlaying(fromPlaylist, 5, "playlist:7", 9)).toBe("elsewhere");
  });

  it("goes by the source alone when the place is not known", () => {
    expect(rowPlaying({ ...fromPlaylist, index: null }, 5, "playlist:7", 9)).toBe("here");
    expect(rowPlaying(fromPlaylist, 5, "playlist:7")).toBe("here");
  });

  it("shows nothing for other tracks or when nothing plays", () => {
    expect(rowPlaying(fromPlaylist, 6, "playlist:7", 2)).toBeNull();
    expect(rowPlaying({ current: null, sourceRef: null, index: null }, 5, "playlist:7", 2)).toBeNull();
    expect(rowPlaying(fromPlaylist, undefined, "playlist:7", 2)).toBeNull();
  });
});

describe("listState", () => {
  const on = { ref: "playlist:7", playing: true, error: null };
  it("plays, is paused, or shows nothing for the list it belongs to", () => {
    expect(listState(on, "playlist:7")).toBe("playing");
    expect(listState({ ...on, playing: false }, "playlist:7")).toBe("paused");
  });
  it("shows nothing for another source or none", () => {
    expect(listState(on, "playlist:8")).toBeNull();
    expect(listState({ ...on, ref: undefined }, "playlist:7")).toBeNull();
    expect(listState({ ...on, ref: null }, "favorites")).toBeNull();
  });
  it("does not claim to play after a playback error", () => {
    expect(listState({ ...on, error: "Wiedergabe fehlgeschlagen." }, "playlist:7")).toBeNull();
  });
});
