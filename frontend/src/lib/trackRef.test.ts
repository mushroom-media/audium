// Source plus id (trackRef.ts): the ids of the device in the mixed library, and back.
import { describe, expect, it } from "vitest";
import { DEVICE_BASE, deviceId, fromDevice, onDevice, originOf, parseSourceRef, rawId, sourceRef, toDeviceParams } from "./trackRef";

describe("source and id", () => {
  it("keeps the ids of the two libraries apart and gets each back", () => {
    expect(deviceId(7)).toBe(DEVICE_BASE + 7);
    expect(originOf(7)).toBe("server");
    expect(originOf(deviceId(7))).toBe("device");
    expect(onDevice(deviceId(1))).toBe(true);
    expect(onDevice(1)).toBe(false);
    expect(rawId(deviceId(7))).toBe(7);
    expect(rawId(7)).toBe(7);
    expect(Number.isSafeInteger(deviceId(1_000_000_000))).toBe(true);
  });

  it("writes and reads a source and an id as text", () => {
    expect(sourceRef(123)).toBe("server:123");
    expect(sourceRef(deviceId(45))).toBe("device:45");
    expect(parseSourceRef("server:123")).toBe(123);
    expect(parseSourceRef("device:45")).toBe(deviceId(45));
    for (const bad of ["", "123", "disk:1", "device:", "device:-1", "server:1x", "device:9999999999999999"]) expect(parseSourceRef(bad)).toBeNull();
  });

  it("shifts every id in an answer of the device and marks its tracks", () => {
    const album = {
      id: 3,
      title: "A",
      artist_id: 2,
      tracks: [{ id: 9, title: "T", album_id: 3, artist_id: 2, duration_ms: 1, artists: [{ id: 2, name: "X" }], cover: "abc" }],
      discs: [{ disc_no: 1, title: null }],
    };
    const out = fromDevice(album);
    expect(out.id).toBe(deviceId(3));
    expect(out.artist_id).toBe(deviceId(2));
    expect(out.tracks[0]).toMatchObject({ id: deviceId(9), album_id: deviceId(3), artist_id: deviceId(2), origin: "device", cover: "abc" });
    expect(out.tracks[0].artists[0].id).toBe(deviceId(2));
    expect(out.discs).toEqual([{ disc_no: 1, title: null }]);
    expect(album.id).toBe(3); // the answer itself is left as it was
    expect(fromDevice(null)).toBeNull();
    expect(fromDevice("x")).toBe("x");
    // Search results and playlist items: lists below known keys.
    const search = fromDevice({ tracks: [{ id: 1, title: "T", album_id: 1, duration_ms: 1 }], albums: [{ id: 2 }], artists: [{ id: 3, name: "A" }] });
    expect([search.tracks[0].id, search.albums[0].id, search.artists[0].id]).toEqual([deviceId(1), deviceId(2), deviceId(3)]);
    expect(fromDevice({ items: [{ item_id: 5, track: { id: 4, title: "T", album_id: 1, duration_ms: 1 } }] }).items[0]).toMatchObject({ item_id: 5 });
  });

  it("turns the ids of a request back into the device's own", () => {
    expect(toDeviceParams({ artist_id: deviceId(4), q: "x", ids: [deviceId(1), deviceId(2)] })).toEqual({ artist_id: 4, q: "x", ids: [1, 2] });
    expect(toDeviceParams(undefined)).toBeUndefined();
    expect(toDeviceParams({ appears_on: deviceId(8), album_id: 3 })).toEqual({ appears_on: 8, album_id: 3 });
  });
});
