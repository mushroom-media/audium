// Reloads the app's page at a moment at which no answer of a Tauri command can reach the new one
// (reload.android.ts). Runs in the page (page.evaluate), so it uses nothing from outside itself.

export type Tracked = Window & {
  __TAURI_INTERNALS__: { callbacks: Map<number, unknown>; invoke: (cmd: string) => Promise<unknown> };
  /** The WebView's channel to Rust (wry), which every command of the app leaves through. */
  ipc: { postMessage: (message: string) => void };
  e2ePending?: Set<number>;
};

/** Reloads the page if no command waits for its answer; true once that happened. From then on the
 * old page's commands stay in the page: its timers run until the new page is there (the player
 * sends its upcoming tracks then), and Rust's answer would land in the new page. The channel is
 * wry's `window.ipc`: Tauri's own `invoke` and `postMessage` cannot be replaced (not writable, an
 * assignment does nothing). The check and the reload are one task of the page, so no command can
 * start in between. */
export function reloadIfQuiet(w: Tracked = window as unknown as Tracked): boolean {
  const pending = w.e2ePending;
  if (!pending) return true; // the new page: the reload has happened
  if (pending.size > 0) return false;
  const silent = () => {};
  w.ipc.postMessage = silent;
  if (w.ipc.postMessage !== silent) throw new Error("window.ipc.postMessage cannot be replaced: the old page's commands would go on");
  w.location.reload();
  return true;
}
