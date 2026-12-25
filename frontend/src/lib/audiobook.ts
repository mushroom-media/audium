// Audiobooks in the player and on the pages: what differs from music (no shuffle, repeat or heart;
// ±30 seconds, chapters, a sleep timer, the place is remembered). Logic here, the markup in
// components/Book*.svelte.

import { msg } from "./i18n.svelte";
import type { Album, AlbumDetail } from "./api";
import { get, put } from "./api";
import { player } from "./player.svelte";

export const SKIP_SECONDS = 30;
/** How often the place in a book is saved while it plays. */
export const SAVE_EVERY_MS = 15_000;

export interface Chapter {
  position: number;
  title: string;
  start_ms: number;
  end_ms: number;
}

/** The place `delta` seconds from `position`, kept inside the track. */
export function skipTarget(position: number, delta: number, duration: number): number {
  const target = position + delta;
  return Math.max(0, duration > 0 ? Math.min(target, duration) : target);
}

/** A button handler that skips `delta` seconds (made while the page is built, so it is a plain value). */
export const skipBy = (delta: number) => () => player.seek(skipTarget(player.position, delta, player.duration));

/** The chapter `seconds` into the track, or -1 for a track without chapters. */
export function chapterIndex(chapters: readonly Chapter[], seconds: number): number {
  const ms = seconds * 1000;
  let found = -1;
  chapters.forEach((c, i) => {
    if (c.start_ms <= ms) found = i;
  });
  return found;
}

/** Where the chapter `seconds` lies in ends, in seconds; null without chapters. */
export function chapterEnd(chapters: readonly Chapter[], seconds: number): number | null {
  const i = chapterIndex(chapters, seconds);
  return i < 0 ? null : chapters[i].end_ms / 1000;
}

/** Marks on the seek bar: where each chapter after the first starts, in percent of the track. */
export function chapterMarks(chapters: readonly Chapter[], durationSeconds: number): number[] {
  if (durationSeconds <= 0) return [];
  return chapters.filter((c) => c.start_ms > 0).map((c) => (c.start_ms / 1000 / durationSeconds) * 100);
}

export const isBook = (album: Pick<Album, "kind"> | null | undefined): boolean => album?.kind === "audiobook";

/** How far a book has come, 0..100, from the place in its track. */
export function progressPercent(positionMs: number, durationMs: number): number {
  return durationMs > 0 ? Math.max(0, Math.min(100, Math.round((positionMs / durationMs) * 100))) : 0;
}

/** What the start page asks the albums list for ("all" asks for everything). */
export const kindQuery = (home: "all" | "music" | "audiobook"): { kind?: string } => (home === "all" ? {} : { kind: home });

export interface ContinueItem {
  album: Album;
  track_id: number;
  position_ms: number;
  updated_at: number;
}

export const bookSource = (album: Pick<Album, "id" | "title">) => ({
  kind: msg("Hörbuch"),
  name: album.title,
  path: `/albums/${album.id}`,
  ref: `album:${album.id}`,
  audiobook: true,
});

/** Plays a book from where the user left off: its track, at the saved place. */
export async function resumeBook(item: ContinueItem): Promise<void> {
  const detail = await get<AlbumDetail>(`/albums/${item.album.id}`);
  const index = Math.max(
    0,
    detail.tracks.findIndex((tr) => tr.id === item.track_id),
  );
  player.playTracks(detail.tracks, index, false, bookSource(detail));
  player.seek(item.position_ms / 1000);
}

/** The click handler of a "continue" card. */
export const resumeOf = (item: ContinueItem) => () => void resumeBook(item);

/** Remembers the place in the track that plays now (a book only), for "Weiterhören" and Subsonic apps. */
export function savePlace(): Promise<unknown> | undefined {
  const track = player.current;
  if (!player.audiobook || !track) return undefined;
  return put(`/tracks/${track.id}/progress`, { position_ms: Math.round(player.position * 1000) }).catch(() => {});
}

/** Where an album's queue comes from: a book plays as one (±30 s, chapters, remembers the place). */
export const albumSource = (album: Pick<Album, "id" | "title" | "kind">) =>
  isBook(album) ? bookSource(album) : { kind: "Album", name: album.title, path: `/albums/${album.id}`, ref: `album:${album.id}` };
