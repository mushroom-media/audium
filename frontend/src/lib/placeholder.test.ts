// Placeholders (placeholder.ts): the reference says nothing about the track and only this device
// can read it; the notice comes once per playlist (localNotice.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubEnv("VITE_AUDIUM_APP", "1"); // the app's English texts load only in the app build
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

vi.stubGlobal("document", { documentElement: {}, addEventListener: () => {} });

const { deviceKey, refOf, resolveRef, noticeDue, noticeShown } = await import("./placeholder");
const { localNotice, NOTICE_MS, tellOnce } = await import("./localNotice");
const uiMod = await import("./ui.svelte");
const ui_ = () => ({ ui: uiMod.ui });
const { setLanguage } = await import("./i18n.svelte");
const { deviceId } = await import("./trackRef");

beforeEach(() => {
  store.clear();
  setLanguage("de");
});

describe("the reference of a track of the device", () => {
  it("is made once per installation, random and kept", () => {
    const key = deviceKey();
    expect(key).toMatch(/^[0-9a-f]{12}$/);
    expect(deviceKey()).toBe(key);
    expect(store.get("audium.deviceKey")).toBe(key);
    store.clear();
    expect(deviceKey()).not.toBe(key);
  });

  it("makes a new key when the stored one is broken", () => {
    store.set("audium.deviceKey", "nonsense");
    expect(deviceKey()).toMatch(/^[0-9a-f]{12}$/);
  });

  it("resolves to the track here, whichever form the id comes in, and says nothing else", () => {
    const ref = refOf(deviceId(12345));
    expect(ref).toMatch(/^[0-9a-f]{12}\.[0-9a-z]+$/);
    expect(resolveRef(ref)).toBe(12345);
    expect(refOf(12345)).toBe(ref);
    // What the server stores: a key and a number. Nothing of the file, the title, the artist.
    expect(ref.length).toBeLessThan(25);
  });

  it("does not resolve the references of other devices or garbage", () => {
    const mine = refOf(deviceId(5));
    const other = "000000000000" + mine.slice(12);
    for (const bad of [other, "x.5", `${deviceKey()}.`, `${deviceKey()}.A!`, `${deviceKey()}.0`, `${deviceKey()}`, `${deviceKey()}5`])
      expect(resolveRef(bad)).toBeNull();
  });
});

describe("the notice that local tracks stay on this device", () => {
  it("is shown a moment after the confirmation, once, by tellOnce", () => {
    vi.useFakeTimers();
    try {
      const { ui } = ui_();
      tellOnce(9, [deviceId(1)]);
      tellOnce(9, [deviceId(2)]);
      expect(ui.toast).toBeNull();
      vi.advanceTimersByTime(2800);
      expect(ui.toast?.text).toContain("Lokale Titel");
      ui.toast = null;
      vi.advanceTimersByTime(8000);
      expect(ui.toast).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is due once per playlist", () => {
    expect(noticeDue(7)).toBe(true);
    noticeShown(7);
    expect(noticeDue(7)).toBe(false);
    expect(noticeDue(8)).toBe(true);
  });

  it("is said when a track of the device goes into a playlist of the server, once", () => {
    const text = localNotice(7, [3, deviceId(4)]);
    expect(text).toBe("Lokale Titel liegen nur auf diesem Gerät. Auf anderen Geräten werden sie nicht angezeigt oder gespielt.");
    expect(localNotice(7, [deviceId(9)])).toBeNull();
    expect(localNotice(8, [deviceId(9)])).not.toBeNull();
    expect(NOTICE_MS).toBeGreaterThan(2600);
  });

  it("is in English too", () => {
    setLanguage("en");
    expect(localNotice(1, [deviceId(1)])).toBe("Local tracks lie on this device only. On other devices they are not shown or played.");
  });

  it("is not due without a track of the device, or for a playlist of the device itself", () => {
    expect(localNotice(7, [1, 2, 3])).toBeNull();
    expect(localNotice(deviceId(1), [deviceId(2)])).toBeNull();
    expect(noticeDue(7)).toBe(true); // nothing was marked
  });

  it("keeps working when the browser keeps nothing", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("private");
      },
      setItem: () => {
        throw new Error("private");
      },
    });
    expect(deviceKey()).toMatch(/^[0-9a-f]{12}$/);
    noticeShown(1);
    expect(noticeDue(1)).toBe(true);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
});
