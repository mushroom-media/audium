import { describe, expect, it } from "vitest";
import { homeSections } from "./homeSections";

const two = [1, 2];

describe("homeSections", () => {
  it("shows only the first section's placeholders while everything loads", () => {
    expect(homeSections({ played: null, radios: null, playlistsLoaded: false, waited: false })).toEqual({
      played: true,
      radios: false,
      lists: false,
      recent: false,
    });
  });

  it("holds back the sections below one that still loads, even when their data is there", () => {
    expect(homeSections({ played: null, radios: two, playlistsLoaded: true, waited: false })).toEqual({
      played: true,
      radios: false,
      lists: false,
      recent: false,
    });
    expect(homeSections({ played: two, radios: null, playlistsLoaded: true, waited: false })).toEqual({
      played: true,
      radios: true,
      lists: false,
      recent: false,
    });
  });

  it("shows the playlists before their data and the new albums only after it", () => {
    expect(homeSections({ played: two, radios: two, playlistsLoaded: false, waited: false })).toEqual({
      played: true,
      radios: true,
      lists: true,
      recent: false,
    });
    expect(homeSections({ played: two, radios: two, playlistsLoaded: true, waited: false })).toEqual({
      played: true,
      radios: true,
      lists: true,
      recent: true,
    });
  });

  it("leaves out empty sections (no history, no radios, or their request failed)", () => {
    expect(homeSections({ played: [], radios: [], playlistsLoaded: true, waited: false })).toEqual({
      played: false,
      radios: false,
      lists: true,
      recent: true,
    });
  });

  it("does not let a hanging request hold back the page after the wait", () => {
    expect(homeSections({ played: null, radios: null, playlistsLoaded: false, waited: true })).toEqual({
      played: false,
      radios: false,
      lists: true,
      recent: true,
    });
    // A late answer still shows.
    expect(homeSections({ played: two, radios: null, playlistsLoaded: false, waited: true })).toEqual({
      played: true,
      radios: false,
      lists: true,
      recent: true,
    });
  });
});
