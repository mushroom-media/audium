// Desktop app: an update that is ready gets installed while nobody uses the app. Windows installs
// a downloaded update only when the app closes, and macOS and Linux run the new version only
// after a restart, so an app that stays open for weeks never got one. After about 30 minutes
// without use (nothing plays, the window is not in front, nobody typed or clicked) it restarts
// into the new version and comes back as it was: the same page, window and queue (paused). The
// decision is `restartNow`, a pure function; app/src-tauri/src/update.rs does the restart.

/** Unused this long, the app may restart for an update. */
export const IDLE_MS = 30 * 60 * 1000;

export interface IdleState {
  /** An update is downloaded (Windows) or installed for the next start (macOS, Linux). */
  updateReady: boolean;
  /** Music plays, or is about to (buffering). */
  playing: boolean;
  /** The app window is in front (has the focus). */
  focused: boolean;
  /** A dialog is open (it may hold unsaved input). */
  dialogOpen: boolean;
  /** Text is being typed into: a text field has the focus. */
  typing: boolean;
  /** Milliseconds since the last use: input, or music playing. */
  idleMs: number;
}

/** Whether to restart into the update now. Never while the app is in use in any way. */
export function restartNow(s: IdleState): boolean {
  return s.updateReady && !s.playing && !s.focused && !s.dialogOpen && !s.typing && s.idleMs >= IDLE_MS;
}

/** Where the app was, for the start after the restart. */
export interface Restore {
  path: string;
  nowPlaying: boolean;
  queueOpen: boolean;
}

const RESTORE_KEY = "audium.restoreAfterUpdate";

export function saveRestore(r: Restore, storage: Pick<Storage, "setItem"> = localStorage) {
  try {
    storage.setItem(RESTORE_KEY, JSON.stringify(r));
  } catch {
    /* no storage: the app starts on its first page */
  }
}

/** The place saved before a restart for an update, once (it is forgotten as it is read). */
export function takeRestore(storage: Pick<Storage, "getItem" | "removeItem"> = localStorage): Restore | null {
  try {
    const raw = storage.getItem(RESTORE_KEY);
    if (!raw) return null;
    storage.removeItem(RESTORE_KEY);
    const r = JSON.parse(raw);
    if (typeof r?.path !== "string" || !r.path.startsWith("/")) return null;
    return { path: r.path, nowPlaying: !!r.nowPlaying, queueOpen: !!r.queueOpen };
  } catch {
    return null;
  }
}
