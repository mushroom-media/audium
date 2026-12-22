// Settings > Devices: the "Entfernen" button of an offline device names the device, so a screen
// reader's button list is not a row of identical "Entfernen".
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";

const Devices = (await import("./Devices.svelte")).default;
const { devices } = await import("../../lib/devices.svelte");

describe("Settings > Devices", () => {
  it("names the device in each remove button", () => {
    devices.list = [
      { id: "a", name: "Altes Handy", kind: "phone", online: false, since: 0, status: null, controllers: [] },
      { id: "b", name: "Küchen-Laptop", kind: "desktop", online: false, since: 0, status: null, controllers: [] },
    ];
    const body = render(Devices).body;
    expect(body).toContain('aria-label="Altes Handy entfernen"');
    expect(body).toContain('aria-label="Küchen-Laptop entfernen"');
    devices.list = [];
  });
});
