// The download symbol on an album's or playlist's page: its button on Android, its state in the
// symbol itself, the failures in words and the progress for screen readers beside the button.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });
vi.stubEnv("VITE_AUDIUM_APP", "1");

const native = vi.hoisted(() => ({ on: true }));
vi.mock("../native", () => ({
  get nativePlayback() {
    return native.on;
  },
}));

const { default: DownloadStatus } = await import("./DownloadStatus.svelte");
const { downloads } = await import("../downloadState.svelte");

const subject = { kind: "album", id: 7 } as never;
const html = () => render(DownloadStatus, { props: { subject, key: "album:7" } }).body;
const put = (done: number, failed = 0, tracks = 4) => {
  downloads.sets["album:7"] = { tracks, done, failed };
};

beforeAll(() => {
  native.on = true;
});
afterEach(() => {
  delete downloads.sets["album:7"];
  native.on = true;
});

describe("DownloadStatus", () => {
  it("is a toggle button named after the download that shows the arrow when nothing is loaded", () => {
    const body = html();
    expect(body).toContain('aria-label="Herunterladen"');
    expect(body).toContain('aria-pressed="false"');
    expect(body).not.toContain("progressbar");
  });

  it("says the progress beside the button while it loads, not inside it", () => {
    put(1);
    const body = html();
    expect(body).toContain('aria-pressed="true"');
    expect(body).toContain('role="progressbar"');
    expect(body).toContain('aria-valuenow="25"');
    expect(body.indexOf("</button>")).toBeLessThan(body.indexOf("progressbar"));
  });

  it("shows no words when it is done, only the symbol and a once-said status", () => {
    put(4);
    const body = html();
    expect(body).not.toContain("progressbar");
    expect(body).toContain('role="status"');
    expect(body).toContain("Heruntergeladen");
    expect(body).toContain('stroke-dashoffset="0"');
  });

  it("names the failures in words", () => {
    put(3, 1);
    expect(html()).toContain("3 von 4 heruntergeladen, 1 fehlgeschlagen");
  });

  it("names the failures of a set still loading", () => {
    put(1, 1, 5);
    expect(html()).toContain("1 fehlgeschlagen");
  });

  it("has no button on a computer, only the symbol once there is a download", () => {
    native.on = false;
    expect(html()).not.toContain("<button");
    put(4);
    const body = html();
    expect(body).not.toContain("<button");
    expect(body).toContain("<svg");
  });
});
