import { saveSettings } from "./session.svelte";
import { msg } from "./i18n.svelte";
import { player } from "./player.svelte";
import type { Chapter } from "./audiobook";

/** The click handler of a chapter in the list: go to where it begins. */
export const chapterGoes = (chapter: Chapter) => () => player.seek(chapter.start_ms / 1000);

export type HomeKind = "all" | "music" | "audiobook";

export const HOME_KINDS: { kind: HomeKind; label: string }[] = [
  { kind: "all", label: msg("Alles|Hörbücher") },
  { kind: "music", label: msg("Musik") },
  { kind: "audiobook", label: msg("Hörbücher") },
];

/** The click handler of a chip of the start page; the choice is kept in the user's settings. */
export const chipPicks = (kind: HomeKind) => () => void saveSettings({ home_kind: kind });

/** The change handler of the checkbox that shows or hides audiobooks (menu item and start page section). */
export const booksToggle = (e: Event) => void saveSettings({ audiobooks: (e.currentTarget as HTMLInputElement).checked ? "on" : "off" });
