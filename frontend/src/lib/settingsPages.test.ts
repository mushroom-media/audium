import { describe, expect, it } from "vitest";
import { visibleSettingsPages } from "./settingsPages";

const ids = (isAdmin: boolean, demo: boolean) => visibleSettingsPages(isAdmin, demo).map((p) => p.id);

describe("visibleSettingsPages", () => {
  it("keeps the account page in demo mode, since logging out lives there", () => {
    expect(ids(false, true)).toContain("account");
  });

  it("hides the pages that only change things in demo mode", () => {
    expect(ids(false, true)).not.toContain("devices");
    expect(ids(false, true)).not.toContain("apps");
  });

  it("shows server pages to admins only", () => {
    expect(ids(false, false)).not.toContain("users");
    expect(ids(true, false)).toContain("users");
    expect(ids(false, false)).toEqual(expect.arrayContaining(["account", "devices", "apps"]));
  });
});

describe("visibleSettingsPages for the device's own music", () => {
  const device = visibleSettingsPages(false, true, true).map((p) => p.id);

  it("shows the device's music folders in the app, with or without a server, not in a browser", () => {
    expect(device).toContain("device");
    expect(visibleSettingsPages(false, false, false, true).map((p) => p.id)).toContain("device");
    expect(ids(false, false)).not.toContain("device");
  });

  it("leaves out what needs a server: account, other devices, apps", () => {
    for (const id of ["account", "devices", "apps"]) expect(device).not.toContain(id);
    expect(device).toEqual(expect.arrayContaining(["playback", "appearance", "about"]));
  });
});

describe("visibleSettingsPages for downloads", () => {
  it("shows them in the app with a server only", () => {
    const of = (onDevice: boolean, inApp: boolean) => visibleSettingsPages(false, false, onDevice, inApp).map((p) => p.id);
    expect(of(false, true)).toContain("downloads");
    expect(of(true, true)).not.toContain("downloads");
    expect(of(false, false)).not.toContain("downloads");
  });
});
