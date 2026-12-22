// "Gerät steuern": a device that plays shows the cover of its track on the right, round; without
// a cover the wave icon stays, and a device that plays nothing shows neither.
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const { default: DevicePicker } = await import("./DevicePicker.svelte");
const { devices } = await import("../devices.svelte");
const { coverUrl } = await import("../api");

const device = (id: string, playing: boolean, cover: string | null, online = true) => ({
  id,
  name: `Gerät ${id}`,
  kind: "phone" as const,
  online,
  since: 0,
  controllers: [],
  status: { playing, track: { id: 1, title: "Lied", artist: "Band", cover } } as never,
});
const html = (...list: ReturnType<typeof device>[]) => {
  devices.list = list;
  return render(DevicePicker, { props: {} }).body;
};

describe("DevicePicker", () => {
  it("shows the cover of the playing track, round and without a second announcement", () => {
    const body = html(device("a", true, "abc123"));
    expect(body).toContain(coverUrl("abc123", 64));
    expect(body).toContain('role="img"');
    expect(body).toContain("round");
    expect(body).toContain('alt=""');
    expect(body.split('aria-label="spielt"').length - 1).toBe(1);
  });

  it("keeps the wave icon when the track has no cover", () => {
    const body = html(device("a", true, null));
    expect(body).not.toContain("<img");
    expect(body).toContain('aria-label="spielt"');
  });

  it("shows nothing on the right when the device is paused or offline", () => {
    const body = html(device("a", false, "abc123"), device("b", true, "abc123", false));
    expect(body).not.toContain('aria-label="spielt"');
    expect(body).not.toContain("<img");
  });
});
