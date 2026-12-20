// Whether the server answers. Every request reports here (api.ts): a request that fails at the
// network level (no answer at all, not an error status) means the server may be out of reach, any
// answer means it is there. A short gap (Wi-Fi change, a server restart) must not show: requests
// are retried quietly and wait for the server (api.ts), and only after GRACE_MS without any answer
// the shell shows a notice. A ping looks for the server every few seconds meanwhile.

import { ping } from "./api";

export const link = $state({
  /** The server has not answered for longer than the grace period: the shell says so. */
  offline: false,
  /** Bumped when pages shown from a remembered session should load again (session.svelte.ts). */
  epoch: 0,
  /** Counts the times the notice came up (a real gap, not a single failed request). */
  downs: 0,
});

/** How long the server may stay silent before the notice shows (confirmed with users: 5 s). */
export const GRACE_MS = 5000;
const PING_MS = 5000;
/** Pings while within the grace period: the first answer ends the wait. */
const QUICK_PING_MS = [500, 1000, 2000];

let failingSince: number | null = null;
let graceTimer: ReturnType<typeof setTimeout> | undefined;
let pingTimer: ReturnType<typeof setTimeout> | undefined;
let waiters: (() => void)[] = [];
let returns: (() => void)[] = [];

/** True while no answer has come since a failure (within the grace period or after it). */
export function failing(): boolean {
  return failingSince !== null;
}

/** For how long no answer has come; 0 while the server answers. */
export function failingFor(): number {
  return failingSince === null ? 0 : Date.now() - failingSince;
}

/** A request got no answer. Starts the grace period; the notice shows only if it runs out. */
export function linkFailed() {
  if (failingSince !== null) return;
  failingSince = Date.now();
  graceTimer = setTimeout(linkDown, GRACE_MS);
  schedulePing(0);
}

function schedulePing(attempt: number) {
  clearTimeout(pingTimer);
  const wait = QUICK_PING_MS[attempt] ?? PING_MS;
  pingTimer = setTimeout(() => {
    ping().then((ok) => (ok ? linkUp() : failingSince !== null && schedulePing(attempt + 1)));
  }, wait);
}

/** The server is out of reach for longer than the grace period (or the system says so). */
export function linkDown() {
  if (failingSince === null) {
    failingSince = Date.now();
    schedulePing(QUICK_PING_MS.length);
  }
  clearTimeout(graceTimer);
  if (!link.offline) link.downs++;
  link.offline = true;
}

/** Any answer from the server: requests waiting for it go again, the notice goes away. */
export function linkUp() {
  if (failingSince === null && !link.offline) return;
  const wasOffline = link.offline;
  failingSince = null;
  link.offline = false;
  clearTimeout(graceTimer);
  clearTimeout(pingTimer);
  const ready = waiters;
  waiters = [];
  for (const go of ready) go();
  if (wasOffline || ready.length) for (const fn of returns) fn();
}

/** Resolves once the server answers again (at once if nothing failed). Rejects when `signal` aborts. */
export function whenOnline(signal?: AbortSignal): Promise<void> {
  if (failingSince === null && !link.offline) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const go = () => {
      signal?.removeEventListener("abort", stop);
      resolve();
    };
    const stop = () => {
      waiters = waiters.filter((w) => w !== go);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop, { once: true });
    waiters.push(go);
  });
}

/** Calls `fn` each time the server answers again after a gap (e.g. to resume a broken stream). */
export function onReturn(fn: () => void): () => void {
  returns.push(fn);
  return () => {
    returns = returns.filter((r) => r !== fn);
  };
}

/** How often the server is looked for while the app is in front and nothing else asks. */
export const WATCH_MS = 3000;

let unwatch: (() => void) | undefined;

/** One look at the server, outside of any request: an answer ends a gap, none starts one. */
function check() {
  void ping().then((ok) => (ok ? linkUp() : linkFailed()));
}

/**
 * Notices on its own that the server is gone or back. The system's own view ("offline" event) only
 * knows "no network at all": a change from Wi-Fi to mobile data stays "online" and raises nothing,
 * so with no request running the app would not notice. Hence a regular ping while the app is in
 * front (none in the background, to spare the battery), one at once on return to the app and one
 * when the kind of connection changes. Offline means "server not reachable", not "other network".
 */
export function watchLink() {
  unwatchLink();
  let timer: ReturnType<typeof setInterval> | undefined;
  const sync = () => {
    clearInterval(timer);
    timer = undefined;
    if (document.visibilityState === "hidden") return;
    check();
    timer = setInterval(check, WATCH_MS);
  };
  const connection = (navigator as { connection?: EventTarget }).connection;
  window.addEventListener("offline", linkFailed);
  window.addEventListener("online", check);
  document.addEventListener("visibilitychange", sync);
  connection?.addEventListener("change", check);
  sync();
  unwatch = () => {
    clearInterval(timer);
    window.removeEventListener("offline", linkFailed);
    window.removeEventListener("online", check);
    document.removeEventListener("visibilitychange", sync);
    connection?.removeEventListener("change", check);
  };
}

/** Tests only: stops watching. */
export function unwatchLink() {
  unwatch?.();
  unwatch = undefined;
}

/** Tests only: back to the start. */
export function resetLink() {
  clearTimeout(graceTimer);
  clearTimeout(pingTimer);
  failingSince = null;
  waiters = [];
  returns = [];
  link.offline = false;
  link.epoch = 0;
}
