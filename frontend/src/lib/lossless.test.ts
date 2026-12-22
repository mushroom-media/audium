// The "Lossless" tag shows only for a lossless file that plays as it is.
import { describe, expect, it } from "vitest";
import { isLossless, losslessTag } from "./lossless";

describe("isLossless", () => {
  it("knows the lossless codecs that play as they are", () => {
    for (const codec of ["flac", "alac", "pcm"]) expect(isLossless(codec)).toBe(true);
  });

  it("is false for lossy and unknown codecs", () => {
    for (const codec of ["mp3", "aac", "opus", "vorbis", "", null, undefined]) expect(isLossless(codec)).toBe(false);
  });
});

describe("losslessTag", () => {
  it("names the format of a lossless file played as it is", () => {
    expect(losslessTag("flac", "raw")).toBe("FLAC");
    expect(losslessTag("alac", "raw")).toBe("ALAC");
    expect(losslessTag("pcm", "raw")).toBe("PCM");
  });

  it("is hidden when the stream is converted", () => {
    for (const format of ["opus", "aac", "mp3"] as const) expect(losslessTag("flac", format)).toBeNull();
  });

  it("is hidden while the track is not loaded", () => {
    expect(losslessTag("flac", null)).toBeNull();
  });

  it("is hidden for a lossy file", () => {
    expect(losslessTag("mp3", "raw")).toBeNull();
    expect(losslessTag(null, "raw")).toBeNull();
  });

  it("trusts a downloaded copy only by its file: the track's codec says what the original is", () => {
    expect(losslessTag("flac", "raw", "file:///data/7.flac")).toBe("FLAC");
    expect(losslessTag("pcm", "raw", "asset://x/9.WAV")).toBe("PCM");
    expect(losslessTag("flac", "raw", "file:///data/7.ogg")).toBeNull(); // downloaded as Opus
    expect(losslessTag("alac", "raw", "file:///data/7.m4a")).toBeNull(); // could be AAC
  });
});
