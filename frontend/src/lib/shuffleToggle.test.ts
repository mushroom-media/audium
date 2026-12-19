import { describe, expect, it, vi } from "vitest";
import type { Track } from "./api";
import * as Q from "./queue";
import { playsFrom, shuffleClick, shuffleShown } from "./shuffleToggle";

const album = { kind: "Album", name: "A", path: "/albums/3", ref: "album:3" };
const artist = { kind: "Künstler", name: "B", path: "/artists/7" };

describe("playsFrom", () => {
  it("matches the list the queue plays by its ref", () => {
    expect(playsFrom(album, false, { ref: "album:3" })).toBe(true);
    expect(playsFrom(album, false, { ref: "album:4" })).toBe(false);
    expect(playsFrom(null, false, { ref: "album:3" })).toBe(false);
  });

  it("matches pages without a ref by their path", () => {
    expect(playsFrom(artist, false, { path: "/artists/7" })).toBe(true);
    expect(playsFrom(artist, false, { path: "/artists/8" })).toBe(false);
    // An album started from the artist page is not "the artist".
    expect(playsFrom(album, false, { path: "/albums/3" })).toBe(false);
  });

  it("does not count a radio, which keeps its own order", () => {
    expect(playsFrom({ ...album, ref: "radio:album:3" }, true, { ref: "album:3" })).toBe(false);
    expect(playsFrom(album, true, { ref: "album:3" })).toBe(false);
  });
});

describe("shuffleShown", () => {
  it("shows the queue's mode while the list plays", () => {
    expect(shuffleShown(true, true, false, true)).toBe(true);
    expect(shuffleShown(true, false, true, true)).toBe(false);
    expect(shuffleShown(true, false, true, false)).toBe(false);
  });

  it("shows the remembered setting when the list does not play", () => {
    expect(shuffleShown(false, false, true, true)).toBe(true);
    expect(shuffleShown(false, true, false, true)).toBe(false);
  });

  it("keeps an album's button off while it does not play", () => {
    expect(shuffleShown(false, false, true, false)).toBe(false);
  });
});

describe("shuffleClick", () => {
  const fake = (pref: boolean) => {
    const calls: string[] = [];
    return {
      calls,
      shufflePref: pref,
      toggleShuffle: () => void calls.push("queue"),
      setShufflePref: (on: boolean) => void calls.push(`pref ${on}`),
    };
  };

  it("switches the queue while the list plays, whatever the page", () => {
    for (const follows of [true, false]) {
      const p = fake(false);
      const start = vi.fn();
      shuffleClick(p, true, follows, start);
      expect(p.calls).toEqual(["queue"]);
      expect(start).not.toHaveBeenCalled();
    }
  });

  it("switches the setting on a list that does not play, without starting it", () => {
    const on = fake(false);
    const start = vi.fn();
    shuffleClick(on, false, true, start);
    expect(on.calls).toEqual(["pref true"]);
    const off = fake(true);
    shuffleClick(off, false, true, start);
    expect(off.calls).toEqual(["pref false"]);
    expect(start).not.toHaveBeenCalled();
  });

  it("starts an album shuffled and leaves the setting alone", () => {
    const p = fake(false);
    const start = vi.fn();
    shuffleClick(p, false, false, start);
    expect(start).toHaveBeenCalledOnce();
    expect(p.calls).toEqual([]);
  });
});

describe("switching shuffle while an album plays", () => {
  const track = (id: number) => ({ id, title: `T${id}` }) as Track;
  const tracks = [1, 2, 3, 4, 5, 6].map(track);
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  it("keeps the current track and turns shuffle on, and off restores the album order after it", () => {
    let q = Q.create(tracks, 2);
    const before = Q.current(q);
    q = Q.setShuffle(q, true, rng);
    expect(q.shuffle).toBe(true);
    expect(Q.current(q)).toBe(before);
    q = Q.setShuffle(q, false);
    expect(Q.current(q)).toBe(before);
    expect(q.order.slice(q.pos)).toEqual([2, 3, 4, 5]);
  });
});
