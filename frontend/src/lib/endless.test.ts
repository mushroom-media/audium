import { describe, expect, it } from "vitest";
import type { Track } from "./api";
import { endlessStation, keepsCurrent, runsOut } from "./endless";
import * as Q from "./queue";

const t = (id: number): Track => ({
  id,
  title: `T${id}`,
  artist: "A",
  artist_id: 1,
  album: "B",
  album_id: 1,
  track_no: id,
  disc_no: 1,
  year: 2000,
  duration_ms: 1000,
  codec: "mp3",
  bitrate: 320000,
  cover: null,
});
const tracks = [t(1), t(2), t(3)];
const none = { pool: false, station: false };

describe("runsOut", () => {
  it("only on the last track with nothing more to come", () => {
    const q = Q.create(tracks, 2);
    expect(runsOut(q, none)).toBe(true);
    expect(runsOut(Q.create(tracks, 1), none)).toBe(false);
  });

  it("not with repeat, which plays on by itself", () => {
    const last = Q.create(tracks, 2);
    expect(runsOut({ ...last, repeat: "all" }, none)).toBe(false);
    expect(runsOut({ ...last, repeat: "one" }, none)).toBe(false);
  });

  it("not while a pool or a radio station still adds tracks", () => {
    const last = Q.create(tracks, 2);
    expect(runsOut(last, { pool: true, station: false })).toBe(false);
    expect(runsOut(last, { pool: false, station: true })).toBe(false);
  });

  it("not for an empty queue", () => {
    expect(runsOut(Q.empty, none)).toBe(false);
  });

  it("after shuffle, by play order and not by list order", () => {
    const q: Q.Queue = { ...Q.create(tracks, 0), order: [2, 0, 1], pos: 2, shuffle: true };
    expect(runsOut(q, none)).toBe(true);
    expect(runsOut({ ...q, pos: 0 }, none)).toBe(false);
  });
});

describe("endlessStation", () => {
  it("an album goes on with a station from that album", () => {
    expect(endlessStation({ kind: "Album", name: "Blue", path: "/albums/7", ref: "album:7" }, t(3))).toEqual({
      url: "/albums/7/radio",
      source: { kind: "Radio", name: "Blue", path: "/radio/album/7", ref: "radio:album:7" },
    });
  });

  it("a playlist, a list or anything else from the last track", () => {
    const station = { url: "/tracks/3/radio", source: { kind: "Radio", name: "T3", path: "/radio/track/3", ref: "radio:track:3" } };
    expect(endlessStation({ kind: "Playlist", name: "Mix", ref: "playlist:4" }, t(3))).toEqual(station);
    expect(endlessStation({ kind: "Playlist", name: "Auto", ref: "auto:2" }, t(3))).toEqual(station);
    expect(endlessStation(null, t(3))).toEqual(station);
  });

  it("a station that had nothing more to add starts afresh from its last track", () => {
    expect(endlessStation({ kind: "Radio", name: "Blue", ref: "radio:album:7" }, t(3))?.url).toBe("/tracks/3/radio");
  });

  it("nothing without a track to start from", () => {
    expect(endlessStation({ kind: "Playlist", name: "Mix", ref: "playlist:4" }, null)).toBeNull();
  });
});

describe("radio from the track that plays", () => {
  it("keeps the current track when the station starts with it", () => {
    expect(keepsCurrent([t(3), t(4)], 0, t(3))).toBe(true);
  });
  it("starts anew from another track of the station, or when the station starts elsewhere", () => {
    expect(keepsCurrent([t(3), t(4)], 1, t(3))).toBe(false);
    expect(keepsCurrent([t(5), t(3)], 0, t(3))).toBe(false);
    expect(keepsCurrent([t(3)], 0, null)).toBe(false);
  });
});
