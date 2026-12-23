import { describe, expect, it } from "vitest";
import { asKind, chosenAudiobooks, kindPicker, rootBody, setupBody, withKind } from "./rootKind";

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

describe("rootKind requests", () => {
  it("turns a change event into the folder's kind", () => {
    const got: string[] = [];
    kindPicker((k) => got.push(k))({ currentTarget: { value: "audiobook" } });
    kindPicker((k) => got.push(k))({ currentTarget: { value: "music" } });
    expect(got).toEqual(["audiobook", "music"]);
  });

  it("builds the body to add a folder and to finish the setup", () => {
    expect(rootBody("/music/a", "audiobook")).toEqual({ path: "/music/a", kind: "audiobook" });
    expect(setupBody(["/music/a", "/music/b"], ["/music/b", "/music/x"])).toEqual({ roots: ["/music/a", "/music/b"], audiobooks: ["/music/b"] });
    expect(setupBody(null, ["/music/b"])).toEqual({ roots: null, audiobooks: [] });
  });
});
