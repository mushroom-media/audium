import { describe, expect, it } from "vitest";
import { asKind, chosenAudiobooks, withKind } from "./rootKind";

describe("rootKind", () => {
  it("knows audiobooks and takes everything else for music", () => {
    expect(asKind("audiobook")).toBe("audiobook");
    expect(asKind("music")).toBe("music");
    expect(asKind("")).toBe("music");
  });

  it("marks and unmarks a folder without doubles", () => {
    const one = withKind([], "/music/a", "audiobook");
    expect(withKind(one, "/music/a", "audiobook")).toEqual(["/music/a"]);
    expect(withKind(one, "/music/b", "audiobook")).toEqual(["/music/a", "/music/b"]);
    expect(withKind(one, "/music/a", "music")).toEqual([]);
  });

  it("sends only the audiobook folders that are still chosen", () => {
    expect(chosenAudiobooks(["/music/a", "/music/b"], ["/music/b", "/music/c"])).toEqual(["/music/b"]);
  });
});
