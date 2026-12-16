// The "…" menu of a playlist's header: which of its own entries each kind of playlist gets.
import { describe, expect, it, vi } from "vitest";
import { hasFixedTracks } from "./mine.svelte";
import { autoPlaylistActions, playlistActions } from "./playlistActions";

const own = { isOwner: true, isSmart: false, isFixed: false, canShare: true, canFilter: true, canLeave: false };
const run = {
  share: vi.fn(),
  rule: vi.fn(),
  edit: vi.fn(),
  rename: vi.fn(),
  describe: vi.fn(),
  remove: vi.fn(),
  leave: vi.fn(),
};
const labels = (p: Partial<typeof own>) => playlistActions({ ...own, ...p }, run).map((a) => a.label);

describe("one's own playlist", () => {
  it("offers sharing, editing, the description and deleting", () => {
    expect(labels({})).toEqual(["Teilen", "Bearbeiten", "Beschreibung", "Löschen"]);
  });

  it("offers the rule of a smart playlist, and renaming only", () => {
    expect(labels({ isSmart: true, isFixed: true })).toEqual(["Teilen", "Regel", "Umbenennen", "Beschreibung", "Löschen"]);
  });

  it("offers renaming only for a Rewind, which audium fills", () => {
    const isFixed = hasFixedTracks({ kind: "rewind" });
    expect(labels({ isFixed })).toContain("Umbenennen");
    expect(labels({ isFixed })).not.toContain("Bearbeiten");
  });

  it("has nothing to share with and no filters on the device", () => {
    expect(labels({ canShare: false, canFilter: false })).toEqual(["Umbenennen", "Beschreibung", "Löschen"]);
  });

  it("runs what the entry stands for", () => {
    playlistActions(own, run)[0].run();
    expect(run.share).toHaveBeenCalledOnce();
  });
});

describe("someone else's playlist", () => {
  it("can be taken off one's list, where that is possible", () => {
    expect(labels({ isOwner: false, canLeave: true })).toEqual(["Aus meiner Liste entfernen"]);
    expect(labels({ isOwner: false })).toEqual([]);
  });
});

describe("a playlist audium makes", () => {
  const plain = { canSave: true, saved: false, isAdmin: false, published: true, coverChangeable: true, custom: false };
  const autoRun = {
    save: vi.fn(),
    publish: vi.fn(),
    withdraw: vi.fn(),
    access: vi.fn(),
    rename: vi.fn(),
    cover: vi.fn(),
    rule: vi.fn(),
    excluded: vi.fn(),
    remove: vi.fn(),
  };
  const names = (a: Partial<typeof plain>) => autoPlaylistActions({ ...plain, ...a }, autoRun).map((x) => x.label);

  it("can be saved, and saved no more", () => {
    expect(names({})).toEqual(["Als Playlist speichern"]);
    expect(names({ saved: true })).toEqual(["Nicht mehr speichern"]);
    expect(names({ canSave: false })).toEqual([]);
  });

  it("gives the admin what there is to manage", () => {
    expect(names({ isAdmin: true })).toEqual([
      "Als Playlist speichern",
      "Zurückziehen",
      "Zugriff",
      "Umbenennen",
      "Cover ändern",
      "Entfernte Titel",
      "Ausblenden",
    ]);
    expect(names({ isAdmin: true, published: false, custom: true, coverChangeable: false, canSave: false })).toEqual([
      "Veröffentlichen",
      "Zugriff",
      "Umbenennen",
      "Regel bearbeiten",
      "Entfernte Titel",
      "Löschen",
    ]);
  });
});
