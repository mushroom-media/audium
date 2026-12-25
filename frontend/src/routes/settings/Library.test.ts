// The folder page (Einstellungen > Musikordner) starts with what it showed last time instead of
// placeholders; only the very first visit has none. Reading is the page's first render.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  key: () => null,
  length: 0,
});
vi.stubGlobal("document", { documentElement: {} });

const { default: Library } = await import("./Library.svelte");

const html = () => render(Library).body;
const root = {
  id: 1,
  path: "/music/main",
  kind: "music",
  enabled: true,
  status: "online",
  status_message: null,
  track_count: 120,
  last_scan_at: null,
  exclude_count: 0,
};

beforeEach(() => store.clear());

describe("Musikordner", () => {
  it("shows placeholders on the very first visit", () => {
    const body = html();
    expect(body).toContain('class="bar');
    expect(body).not.toContain("/music/main");
  });

  it("shows the last known folders, counts and scan at once", () => {
    store.set("audium.last.library.roots", JSON.stringify([root]));
    store.set("audium.last.library.stats", JSON.stringify({ tracks: 120, albums: 10, artists: 4, missing_tracks: 0 }));
    store.set("audium.last.library.job", JSON.stringify({ job: null }));
    const body = html();
    expect(body).toContain("/music/main");
    expect(body).toContain("120");
    expect(body).toContain("Noch kein Scan gelaufen.");
    expect(body).not.toContain('class="bar path');
  });

  it("shows a scan that was running as running", () => {
    store.set(
      "audium.last.library.job",
      JSON.stringify({ job: { id: 3, status: "running", progress: 5, total: 10, message: null, result: null, error: null, finished_at: null } }),
    );
    const body = html();
    expect(body).toContain("Scan läuft");
    expect(body).toContain("5 Dateien geprüft");
  });
});

describe("Musik oder Hörbücher pro Ordner", () => {
  it("lets the admin choose what each folder holds, the folder's own choice selected", () => {
    store.set("audium.last.library.roots", JSON.stringify([root, { ...root, id: 2, path: "/music/books", kind: "audiobook" }]));
    const body = html();
    expect(body).toContain('aria-label="Inhalt von /music/books"');
    expect(body).toContain("Hörbücher");
    expect(body.match(/<option value="audiobook" selected/g)?.length).toBe(1);
  });
});
