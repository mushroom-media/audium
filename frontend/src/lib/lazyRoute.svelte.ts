// Pages that load when they are first needed: the start page then needs only its own code, not
// that of every page (less JS to download and run on phones). Once the app is up, preloadRoutes
// fetches the rest in the background, so later navigation does not wait and the service worker
// has all pages for offline use.
import type { Component } from "svelte";

type Loader<P extends Record<string, unknown>> = () => Promise<{ default: Component<P> }>;

export type LazyRoute<P extends Record<string, unknown>> = {
  /** The page, or null while it loads. Reading it starts the loading. */
  readonly component: Component<P> | null;
  /** Loading failed when the page was needed; the page shows a message with retry(). */
  readonly failed: boolean;
  /** `quiet`: a failure only leaves the page to be loaded later (the background preload). */
  load(options?: { quiet?: boolean }): Promise<void>;
  retry(): void;
};

const RELOADED_AT = "audium:chunk-reload";

/** A page's file is missing: usually the server was updated while this tab was open, and the old
 * files are gone. A reload gets the new version. At most once in a minute, so a server that really
 * lacks the file does not cause a reload loop; offline a reload would not help at all. */
export function reloadOnce(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.sessionStorage,
  reload: () => void = () => location.reload(),
  online: boolean = globalThis.navigator?.onLine ?? true,
  now: number = Date.now(),
): boolean {
  if (!online) return false;
  const last = Number(storage?.getItem(RELOADED_AT) ?? 0);
  if (now - last < 60_000) return false;
  try {
    storage?.setItem(RELOADED_AT, String(now));
  } catch {
    return false; // without the guard no reload: it could loop
  }
  reload();
  return true;
}

export function lazyRoute<P extends Record<string, unknown>>(
  loader: Loader<P>,
  /** Returns true when it handled the failure (a reload is under way). */
  onFail: (error: unknown) => boolean = () => reloadOnce(),
): LazyRoute<P> {
  let component = $state.raw<Component<P> | null>(null);
  let failed = $state(false);
  let pending: Promise<void> | null = null;
  // A page that is needed while the quiet preload runs must still report its failure.
  let needed = false;

  function load({ quiet = false } = {}) {
    if (!quiet) needed = true;
    pending ??= loader().then(
      (m) => {
        component = m.default;
      },
      (error) => {
        pending = null; // the next attempt starts anew
        if (needed && !onFail(error)) failed = true;
      },
    );
    return pending;
  }

  return {
    get component() {
      if (!component && !failed) void load();
      return component;
    },
    get failed() {
      return failed;
    },
    load,
    retry() {
      failed = false;
      void load();
    },
  };
}

/** Fetch all pages once the app is idle, a few seconds after the start. Failures stay quiet: the
 * page loads again when it is opened. */
export function preloadRoutes(routes: { load(options?: { quiet?: boolean }): Promise<void> }[], delay = 4000) {
  const idle = (cb: () => void) => ("requestIdleCallback" in globalThis ? requestIdleCallback(cb, { timeout: 5000 }) : setTimeout(cb, 0));
  setTimeout(() => idle(() => routes.forEach((r) => void r.load({ quiet: true }))), delay);
}
