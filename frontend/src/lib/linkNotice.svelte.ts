// What the shell says about the connection (components/LinkNotice.svelte): the offline notice
// hides itself after a few seconds, a small mark stays while the server is away, and its return is
// said for a moment. A short gap says nothing (link.svelte.ts, GRACE_MS).

import { failingFor, GRACE_MS } from "./link.svelte";

/** How long the offline notice and "back again" stay. */
export const OFFLINE_SHOWN_MS = 6000;
export const BACK_SHOWN_MS = 4000;
/** The live region gets its text a moment later: it must be in the page, and empty, before the
 * text comes, else screen readers miss it. The text may also still change right away (the app
 * turns to its downloads), which is then said once. */
export const SAY_DELAY_MS = 300;

export const linkNotice = $state({
  /** The message in view, if any. */
  shown: null as null | "offline" | "back",
  /** The server has been away long enough to say so: the mark stays until it is back. */
  down: false,
  /** The live region's text. */
  said: "",
});

let dueTimer: ReturnType<typeof setTimeout> | undefined;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let sayTimer: ReturnType<typeof setTimeout> | undefined;
let held = false;
let stays = false;

/** The message hides by itself, unless it has the focus or asks the user to do something. */
function arm() {
  clearTimeout(hideTimer);
  const shown = linkNotice.shown;
  if (!shown || held || (shown === "offline" && stays)) return;
  hideTimer = setTimeout(dismissNotice, shown === "offline" ? OFFLINE_SHOWN_MS : BACK_SHOWN_MS);
}

function show(message: "offline" | "back") {
  linkNotice.shown = message;
  arm();
}

/** `offline`: link.offline. `keep`: the offline message stays until it is tapped away. */
export function followLink(offline: boolean, keep = false) {
  if (keep !== stays) {
    stays = keep;
    arm();
  }
  clearTimeout(dueTimer);
  if (!offline) {
    if (!linkNotice.down) return;
    linkNotice.down = false;
    show("back");
  } else if (!linkNotice.down) {
    // A start from the remembered session says "offline" at once (session.svelte.ts): the message
    // still waits for the grace period, so that a short gap then says nothing either.
    const wait = GRACE_MS - failingFor();
    if (wait > 0) dueTimer = setTimeout(goneForGood, wait);
    else goneForGood();
  }
}

function goneForGood() {
  linkNotice.down = true;
  show("offline");
}

/** Tapped away, or its time is over. */
export function dismissNotice() {
  clearTimeout(hideTimer);
  held = false;
  linkNotice.shown = null;
}

/** The message has the focus (`true`): it does not go away under the keyboard. */
export function holdNotice(on: boolean) {
  held = on;
  arm();
}

/** Says `text` to screen readers; "" empties the live region. */
export function sayNotice(text: string) {
  clearTimeout(sayTimer);
  linkNotice.said = "";
  if (text) sayTimer = setTimeout(() => (linkNotice.said = text), SAY_DELAY_MS);
}

/** The shell is gone (logout): nothing is left to say. */
export function resetLinkNotice() {
  clearTimeout(dueTimer);
  dismissNotice();
  sayNotice("");
  stays = false;
  linkNotice.down = false;
}
