// The columns of a track row (TrackRow.svelte, in its stylesheet) for the column head above a
// list (TrackListHead.svelte, inline: the head brings no stylesheet of its own, which keeps the
// CSS the gate measures as it is). trackColumns.test.ts checks that both say the same.

/** The column "downloaded" before the duration. Only the apps with a server have it: App.svelte
 * sets `--dl` on the page, for every row and head; everywhere else `var(--dl,)` is nothing and the grid as before. */
export const DOWNLOAD_COLUMN = "18px";

/** grid-template-columns: number, cover, title, album, (downloaded), duration, buttons. */
export const TRACK_COLUMNS = "40px 44px minmax(0, 1fr) minmax(0, 0.8fr) var(--dl,) 56px auto";
/** Without album (and cover): album pages. */
export const TRACK_COLUMNS_NO_ALBUM = "40px minmax(0, 1fr) var(--dl,) 56px auto";
export const TRACK_GAP = "12px";
/** Left and right of a row; the buttons' room comes on top on the right. */
export const TRACK_PAD_LEFT = 8;
export const TRACK_PAD_RIGHT = 16;
