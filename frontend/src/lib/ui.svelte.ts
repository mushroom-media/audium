// App-wide UI state: the track context menu, the text prompt, short notifications.

import type { IconName } from "./components/Icon.svelte";
import type { Album, Artist, Playlist, Track } from "./api";
import { menuAnchor, openedByKeyboard, type Anchor } from "./contextMenu";
import { t } from "./i18n.svelte";

/** An entry of its own that a page's "…" button adds to the menu (playlistActions.ts). */
export interface MenuAction {
  icon: IconName;
  label: string;
  run: () => void;
}

/** What a context menu is about; each kind has its own entries (see ContextMenu.svelte). */
export type MenuSubject =
  /** `dislike`: radio stations, the track doesn't fit. `remove`: take it out of the queue.
   * `download`: the list is a set of its own to download (an auto-playlist or mix). */
  | {
      kind: "tracks";
      tracks: Track[];
      dislike?: () => void;
      remove?: () => void;
      download?: { kind: "auto"; ref: string; name: string };
      actions?: MenuAction[];
    }
  | { kind: "album"; album: Album }
  | { kind: "artist"; artist: Artist }
  | {
      kind: "playlist";
      playlist: Pick<Playlist, "id" | "name" | "cover" | "cover_preset"> &
        Partial<Pick<Playlist, "owner" | "visibility" | "description" | "item_count" | "duration_ms" | "created_at">>;
      actions?: MenuAction[];
    };

export interface Menu {
  anchor: Anchor;
  label: string;
  subject: MenuSubject;
  /** Gets the focus back when the menu closes without going anywhere. */
  returnFocus: HTMLElement | null;
  /** The … button that opened it: aria-expanded while the menu is open. */
  opener: HTMLElement | null;
  /** Opened with the keyboard: the first entry gets the focus, the phone sheet too. */
  keyboard: boolean;
}

export const ui = $state({
  menu: null as null | Menu,
  prompt: null as null | { title: string; value: string; confirm: string; resolve: (v: string | null) => void },
  /** A question before something is removed (confirmDialog); audium's own, not the browser's. */
  confirm: null as null | {
    title: string;
    message: string;
    confirm: string;
    resolve: (ok: boolean) => void;
    /** A second way ahead (choiceDialog): its button and what it resolves. */
    alt?: { label: string; resolve: () => void };
  },
  toast: null as null | { text: string; id: number },
  share: null as null | { playlistId: number },
  /** The "Info" dialog of a track is open. */
  info: null as null | { trackId: number },
  /** The "Info" dialog of an album, a playlist or an artist (ObjectInfo.svelte). */
  objectInfo: null as null | Extract<MenuSubject, { kind: "album" | "playlist" | "artist" }>,
  /** The "new playlist" dialog is open; it resolves with the created playlist (or null). */
  newPlaylist: null as null | { resolve: (p: Playlist | null) => void },
  /** An admin changes this album's cover (AlbumCover.svelte). */
  albumCover: null as null | { id: number; title: string; artist: string },
  /** Counts album covers set or removed by hand; the album page loads again when it changes. */
  coverChanged: 0,
  /** The "Info" dialog of an artist is open, or with `image` the one for its picture (ArtistDialog.svelte). */
  artistInfo: null as null | { id: number; name: string; image?: boolean },
  /** Counts countries and pictures set or taken back by hand; the artist page loads again when it changes. */
  artistChanged: 0,
});

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** `ms`: a longer notice stays longer (a sentence of advice, not just "done"). */
export function toast(text: string, ms = 2600) {
  clearTimeout(toastTimer);
  ui.toast = { text, id: Date.now() };
  toastTimer = setTimeout(() => (ui.toast = null), ms);
}

/** Opens a context menu: at the mouse on a right-click, below the element from the … button or
 * the context menu key. */
export function openMenu(e: MouseEvent, subject: MenuSubject, label: string) {
  e.preventDefault();
  e.stopPropagation();
  const target = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
  const opening = e as MouseEvent & { pointerType?: string };
  const focused = document.activeElement;
  ui.menu = {
    anchor: menuAnchor(opening, target?.getBoundingClientRect() ?? null),
    label,
    subject,
    returnFocus: focused instanceof HTMLElement && focused !== document.body ? focused : null,
    opener: target?.hasAttribute("aria-haspopup") ? target : null,
    keyboard: openedByKeyboard(opening),
  };
}

/** The menu for one or more tracks. */
export function openTrackMenu(e: MouseEvent, tracks: Track[], label = "", dislike?: () => void, remove?: () => void, actions?: MenuAction[]) {
  const name = label || (tracks.length === 1 ? tracks[0].title : t("{n} Titel", { n: tracks.length }));
  openMenu(e, { kind: "tracks", tracks, dislike, remove, actions }, name);
}

export function promptText(title: string, value = "", confirm = "OK"): Promise<string | null> {
  return new Promise((resolve) => {
    ui.prompt = { title, value, confirm, resolve };
  });
}

/** The user's answer to the open question: true (go ahead), false (cancel) or "alt" (the second way). */
export function answerConfirm(answer: boolean | "alt") {
  const c = ui.confirm;
  ui.confirm = null;
  if (answer === "alt") c?.alt?.resolve();
  else c?.resolve(answer);
}

/** Asks with two ways ahead: "confirm" or "alt"; null when cancelled or closed. */
export function choiceDialog(title: string, message: string, confirm: string, alt: string): Promise<"confirm" | "alt" | null> {
  return new Promise((resolve) => {
    ui.confirm = { title, message, confirm, resolve: (ok) => resolve(ok ? "confirm" : null), alt: { label: alt, resolve: () => resolve("alt") } };
  });
}

/** Asks before doing it; false when cancelled or closed. `confirm`: the button that goes ahead. */
export function confirmDialog(title: string, message: string, confirm: string): Promise<boolean> {
  return new Promise((resolve) => {
    ui.confirm = { title, message, confirm, resolve };
  });
}
