// Looks for the server on its own, so a change of network is noticed without a request running.
// Only the app loads it, after the first page is up (App.svelte). The "offline" event is
// handled by watchLink (link.svelte.ts).
import { ping } from "./api";
import { linkFailed, linkUp } from "./link.svelte";

/** How often the server is looked for while the app is in front and nothing else asks. */
export const WATCH_MS = 3000;
/** After a change of network a request can hang for minutes instead of failing: give up on it. */
export const GIVE_UP_MS = 2000;

/**
 * Notices on its own that the server is gone or back. The system's own view ("offline" event) only
 * knows "no network at all": a change from Wi-Fi to mobile data stays "online" and raises nothing,
 * so with no request running the app would not notice. Hence a regular ping while the app is in
 * front (none in the background, to spare the battery), one at once on return to the app and one
 * when the kind of connection changes. Offline means "server not reachable", not "other network".
 */
export function watchServer() {
  const look = () =>
    document.hidden || Promise.race([ping(), new Promise<boolean>((done) => setTimeout(done, GIVE_UP_MS, false))]).then((ok) => (ok ? linkUp : linkFailed)());
  window.addEventListener("online", look);
  document.addEventListener("visibilitychange", look);
  (navigator as { connection?: EventTarget }).connection?.addEventListener("change", look);
  setInterval(look, WATCH_MS);
  look();
}
