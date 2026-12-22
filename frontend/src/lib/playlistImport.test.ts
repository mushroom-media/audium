// Playlist import: the sentences for what the server says, the file that goes to be matched, and
// which tracks are kept from the preview.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ canPlayType: () => "" }), addEventListener: () => {} });

const calls = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  post: calls.post,
}));

const { ApiError } = await import("./api");
const {
  ACCEPT,
  carriesFiles,
  closeImport,
  credit,
  droppedFile,
  fileDrop,
  importDrop,
  importMessage,
  keptTracks,
  MAX_BYTES,
  readFile,
  saveImport,
  saveOrExplain,
  unsureAt,
  uploadPreview,
} = await import("./playlistImport");
type Preview = import("./playlistImport").ImportPreview;

const track = (id: number) => ({ id, title: `T${id}`, artist: "A", album: "Al", duration_ms: 1000 });
const preview: Preview = {
  format: "csv",
  name: "Mix",
  total: 5,
  found: 2,
  unsure: 2,
  missing: 1,
  entries: [
    { artist: "A", title: "one", status: "found", track: track(1) },
    { artist: "A", title: "two (Remastered)", status: "unsure", track: track(2) },
    { artist: "", title: "three", status: "missing", track: null },
    { artist: "A", title: "four", status: "unsure", track: track(4) },
    { artist: "A", title: "five", status: "found", track: track(5) },
  ],
};

const failure = (message: string) => new ApiError(400, "bad_request", message, undefined, message);

beforeEach(() => vi.clearAllMocks());

describe("importMessage", () => {
  it.each([
    ["the file is empty", "Die Datei ist leer"],
    ["the file is larger than 5 MB", "größer als 5 MB"],
    ["this does not look like a playlist file", "keine Playlist-Datei"],
    ["the file has no tracks", "keine Titel"],
    ["the file has more than 20000 tracks", "mehr als 20.000 Titel"],
    ["the CSV needs a column for the title and one for the artist (found: Foo, Bar)", "Gefunden: Foo, Bar."],
    ["the CSV file is damaged and cannot be read", "beschädigt"],
    ["the XSPF file is not valid XML", "kein gültiges XML"],
    ["the XSPF file uses a DOCTYPE, which is not allowed", "DOCTYPE"],
  ])("says what to do for %s", (server, expected) => {
    expect(importMessage(failure(server))).toContain(expected);
  });

  it.each([405, 404])("tells that the server is too old when it answers %i (it has no import before 0.2.12)", (status) => {
    const message = importMessage(new ApiError(status, "http_error", "Method Not Allowed"));
    expect(message).toContain("0.2.12");
    expect(message).toContain("docker compose pull");
  });

  it("passes an unknown message on and names an unreachable server", () => {
    expect(importMessage(failure("something new"))).toBe("something new");
    expect(importMessage(new TypeError("fetch"))).toContain("Server erreichbar");
  });
});

describe("uploadPreview", () => {
  const file = (size: number, name = "mix.csv") => ({ name, size }) as File;

  it("sends the file with its name and returns the match", async () => {
    calls.post.mockResolvedValue(preview);
    const f = file(10);
    expect(await uploadPreview(f)).toBe(preview);
    expect(calls.post).toHaveBeenCalledWith("/playlists/import/preview?filename=mix.csv", f);
  });

  it("does not send a file the server would refuse", async () => {
    await expect(uploadPreview(file(MAX_BYTES + 1))).rejects.toThrow("größer als 5 MB");
    expect(calls.post).not.toHaveBeenCalled();
  });

  it("turns the server's refusal into a sentence", async () => {
    calls.post.mockRejectedValue(failure("the file has no tracks"));
    await expect(uploadPreview(file(10))).rejects.toThrow("keine Titel");
  });
});

describe("what is kept", () => {
  it("lists the unsure matches by their place in the file", () => {
    expect(unsureAt(preview)).toEqual([1, 3]);
  });

  it("keeps the sure ones and the unsure ones that were not dropped, in order", () => {
    expect(keptTracks(preview, new Set())).toEqual([1, 2, 4, 5]);
    expect(keptTracks(preview, new Set([1]))).toEqual([1, 4, 5]);
    expect(keptTracks(preview, new Set([1, 3]))).toEqual([1, 5]);
  });

  it("shows an entry with its artist, or by title alone", () => {
    expect(credit({ artist: "A", title: "x" })).toBe("A – x");
    expect(credit({ artist: "", title: "x" })).toBe("x");
  });
});

describe("saveImport", () => {
  it("saves the tracks under the name, or under a name of its own when it was emptied", async () => {
    calls.post.mockResolvedValue({ id: 3 });
    expect(await saveImport("  Mix ", [1, 2])).toEqual({ id: 3 });
    expect(calls.post).toHaveBeenCalledWith("/playlists/import", { name: "Mix", track_ids: [1, 2] });
    await saveImport(" ", [1]);
    expect(calls.post).toHaveBeenLastCalledWith("/playlists/import", { name: "Importierte Playlist", track_ids: [1] });
  });
});

describe("readFile", () => {
  it("does nothing without a chosen file", async () => {
    expect(await readFile(undefined)).toBeNull();
    expect(calls.post).not.toHaveBeenCalled();
  });

  it("gives the preview of a file", async () => {
    calls.post.mockResolvedValue(preview);
    expect(await readFile(new File(["x"], "mix.csv"))).toEqual({ preview });
  });

  it("gives the sentence to show when the file is refused", async () => {
    calls.post.mockRejectedValue(failure("x"));
    const result = await readFile(new File(["x"], "mix.csv"));
    expect(result).toEqual({ error: expect.any(String) });
  });
});

describe("saveOrExplain", () => {
  it("gives the saved playlist", async () => {
    calls.post.mockResolvedValue({ id: 3 });
    expect(await saveOrExplain("Mix", [1, 2])).toEqual({ playlist: { id: 3 } });
  });

  it("gives the server's message, or a general one", async () => {
    calls.post.mockRejectedValueOnce(failure("Zu viele Titel"));
    expect(await saveOrExplain("Mix", [1])).toEqual({ error: "Zu viele Titel" });
    calls.post.mockRejectedValueOnce(new Error("network"));
    expect(await saveOrExplain("Mix", [1])).toEqual({ error: "Speichern fehlgeschlagen" });
  });
});

describe("dropped files", () => {
  const file = new File(["a"], "Liked_Songs.csv");
  it("reacts to a drag that carries files only", () => {
    expect(carriesFiles({ dataTransfer: { types: ["Files"] } as unknown as DataTransfer })).toBe(true);
    expect(carriesFiles({ dataTransfer: { types: ["text/plain"] } as unknown as DataTransfer })).toBe(false);
    expect(carriesFiles({ dataTransfer: null })).toBe(false);
  });

  it("takes the first file of a drop", () => {
    expect(droppedFile({ dataTransfer: { files: [file] } as unknown as DataTransfer })).toBe(file);
    expect(droppedFile({ dataTransfer: { files: [] } as unknown as DataTransfer })).toBeNull();
    expect(droppedFile({ dataTransfer: null })).toBeNull();
  });

  const event = (types: string[], files: File[] = []) => {
    const e = { dataTransfer: { types, files }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    return e as typeof e & DragEvent;
  };

  it("counts enter and leave of the children, and hands the dropped file on once", () => {
    const active: boolean[] = [];
    const files: (File | null)[] = [];
    const zone = fileDrop({ onactive: (on) => active.push(on), onfile: (f) => files.push(f) });
    const enter = event(["Files"]);
    zone.enter(enter);
    zone.enter(event(["Files"])); // a child of the zone
    zone.leave(event(["Files"]));
    expect(active).toEqual([true]); // still over the zone
    expect(enter.preventDefault).toHaveBeenCalled();
    zone.leave(event(["Files"]));
    expect(active).toEqual([true, false]);
    zone.leave(event(["Files"])); // an extra leave does nothing
    expect(active).toEqual([true, false]);

    const over = event(["Files"]);
    zone.over(over);
    expect(over.preventDefault).toHaveBeenCalled();
    zone.enter(event(["Files"]));
    const drop = event(["Files"], [file]);
    zone.drop(drop);
    expect(files).toEqual([file]);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(drop.stopPropagation).toHaveBeenCalled(); // a zone inside another one is the only one that takes it
    expect(active).toEqual([true, false, true, false]);
  });

  it("leaves text, links and a disabled zone alone", () => {
    const onfile = vi.fn();
    let enabled = false;
    const zone = fileDrop({ enabled: () => enabled, onfile });
    for (const e of [event(["Files"]), event(["text/plain"])]) {
      zone.enter(e);
      zone.over(e);
      zone.leave(e);
      zone.drop(e);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    enabled = true;
    zone.drop(event(["text/uri-list"]));
    expect(onfile).not.toHaveBeenCalled();
    zone.drop(event(["Files"]));
    expect(onfile).toHaveBeenCalledWith(null);
  });

  it("offers the file chooser the formats the server reads", () => {
    expect(ACCEPT).toBe(".m3u,.m3u8,.csv,.tsv,.txt,.xspf");
  });
});

describe("import started by a drop", () => {
  const file = new File(["a"], "list.m3u8");
  const request = () => ({ open: false, file: null as File | null, over: false });
  const drag = (types: string[], files: File[] = []) => {
    const e = { dataTransfer: { types, files }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    return e as typeof e & DragEvent;
  };

  it("shows the hint while a file is held over and opens the dialog with the file dropped", () => {
    const r = request();
    const zone = importDrop(r, () => true);
    zone.enter(drag(["Files"]));
    expect(r.over).toBe(true);
    zone.drop(drag(["Files"], [file]));
    expect(r).toEqual({ open: true, file, over: false });
  });

  it("leaves the file to the dialog when it is open already", () => {
    const r = { ...request(), open: true };
    importDrop(r, () => true).drop(drag(["Files"], [file]));
    expect(r.file).toBeNull();
    expect(r.open).toBe(true);
  });

  it("does nothing where the user cannot import", () => {
    const r = request();
    const zone = importDrop(r, () => false);
    zone.enter(drag(["Files"]));
    zone.drop(drag(["Files"], [file]));
    expect(r).toEqual(request());
  });

  it("closes the dialog and forgets the file", () => {
    const r = { open: true, file, over: false };
    closeImport(r);
    expect(r).toEqual(request());
  });
});
