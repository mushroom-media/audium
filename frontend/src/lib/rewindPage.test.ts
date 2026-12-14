import { render } from "svelte/server";
import { describe, expect, it, vi } from "vitest";

// The page as the browser shows it when coming back to it: its playlist is remembered.
const entry = vi.hoisted(() => ({ playlist: null as unknown }));
vi.mock("./router.svelte", async (original) => ({
  ...(await original<typeof import("./router.svelte")>()),
  // Only the playlist itself, not its remembered list of tracks.
  recallEntry: (key: string) => (key === "playlist:1" ? entry.playlist : undefined),
}));

const Playlist = (await import("../routes/Playlist.svelte")).default;

const page = (kind: string) => {
  entry.playlist = {
    id: 1,
    name: "Rewind 2026",
    description: null,
    visibility: "private",
    kind,
    rule: null,
    fill_rule: null,
    owner: { id: 1, username: "alice", display_name: "Alice" },
    role: "owner",
    version: 1,
    item_count: 20,
    duration_ms: 1000,
    cover: null,
    cover_preset: null,
    cover_source: "upload",
    created_at: 0,
    updated_at: 0,
  };
  return render(Playlist, { props: { id: "1" } }).body;
};

describe("the page of a Rewind", () => {
  it("offers renaming only, not filling it anew", () => {
    const html = page("rewind");
    expect(html).toContain('aria-label="Umbenennen"');
    expect(html).not.toContain("Playlist bearbeiten");
  });

  it("is unlike an ordinary playlist's", () => {
    expect(page("manual")).toContain("Playlist bearbeiten");
  });
});
