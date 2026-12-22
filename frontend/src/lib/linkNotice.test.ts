// The messages about the connection: the offline one hides itself and can be tapped away, a mark
// stays, the return is said for a moment, and a short gap says nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });

const { GRACE_MS, link, linkDown, linkFailed, linkUp, resetLink } = await import("./link.svelte");
const N = await import("./linkNotice.svelte");
const { default: LinkNotice } = await import("./components/LinkNotice.svelte");
const { setLanguage } = await import("./i18n.svelte");
const { serverSource, useSource } = await import("./source.svelte");

const notice = N.linkNotice;
let serverUp = false;

beforeEach(() => {
  vi.useFakeTimers();
  serverUp = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => (serverUp ? Promise.resolve(new Response('{"status":"ok"}', { status: 200 })) : Promise.reject(new TypeError("Failed to fetch")))),
  );
  vi.stubGlobal("document", { documentElement: {} });
  resetLink();
  N.resetLinkNotice();
});

afterEach(() => {
  useSource(serverSource);
  setLanguage("de");
  vi.useRealTimers();
});

/** What the component's effect does: the notice follows link.offline. */
const follow = (keep?: boolean) => N.followLink(link.offline, keep);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** The server away for longer than the grace period, the notice following. */
async function away(keep?: boolean) {
  linkFailed();
  await pass(GRACE_MS);
  follow(keep); // at once: the grace period is over
}

function back() {
  linkUp();
  follow();
}

describe("the offline notice", () => {
  it("shows when the server is gone, and hides by itself; the mark stays", async () => {
    await away();
    expect(notice).toMatchObject({ shown: "offline", down: true });
    await pass(N.OFFLINE_SHOWN_MS - 1);
    expect(notice.shown).toBe("offline");
    await pass(1);
    expect(notice).toMatchObject({ shown: null, down: true });
    await pass(60_000);
    expect(notice.shown).toBeNull(); // not again while it stays away
  });

  it("can be tapped away before", async () => {
    await away();
    N.dismissNotice();
    expect(notice).toMatchObject({ shown: null, down: true });
  });

  it("stays while it has the focus, and goes after it lost it", async () => {
    await away();
    N.holdNotice(true);
    await pass(60_000);
    expect(notice.shown).toBe("offline");
    N.holdNotice(false);
    await pass(N.OFFLINE_SHOWN_MS);
    expect(notice.shown).toBeNull();
  });

  it("stays until tapped away when it asks the user to do something", async () => {
    await away(true);
    await pass(60_000);
    expect(notice.shown).toBe("offline");
    N.dismissNotice();
    expect(notice.shown).toBeNull();
  });

  it("starts to hide once there is nothing to do any more", async () => {
    await away(true);
    follow(false);
    await pass(N.OFFLINE_SHOWN_MS);
    expect(notice.shown).toBeNull();
  });
});

describe("back again", () => {
  it("is said for a moment", async () => {
    await away();
    await pass(N.OFFLINE_SHOWN_MS);
    back();
    expect(notice).toMatchObject({ shown: "back", down: false });
    await pass(N.BACK_SHOWN_MS - 1);
    expect(notice.shown).toBe("back");
    await pass(1);
    expect(notice.shown).toBeNull();
  });

  it("takes the place of an offline notice still in view, and can be tapped away", async () => {
    await away();
    back();
    expect(notice.shown).toBe("back");
    N.dismissNotice();
    expect(notice).toMatchObject({ shown: null, down: false });
  });
});

describe("a short gap", () => {
  it("says nothing, neither offline nor back", async () => {
    follow(); // at the start, all well
    linkFailed();
    await pass(2000);
    follow();
    serverUp = true;
    await pass(2000);
    follow();
    await pass(GRACE_MS * 2);
    expect(notice).toMatchObject({ shown: null, down: false, said: "" });
  });

  it("says nothing either when the app started from the remembered session", async () => {
    linkDown(); // session.svelte.ts: offline at once
    follow();
    await pass(2000);
    expect(notice).toMatchObject({ shown: null, down: false });
    back();
    await pass(GRACE_MS);
    expect(notice).toMatchObject({ shown: null, down: false });
  });

  it("but a long one at such a start does, after the grace period", async () => {
    linkDown();
    follow();
    await pass(GRACE_MS - 1);
    expect(notice.shown).toBeNull();
    await pass(1);
    expect(notice).toMatchObject({ shown: "offline", down: true });
  });
});

describe("for screen readers", () => {
  it("fills the live region a moment after emptying it, so each message is said", async () => {
    N.sayNotice("Wieder verbunden");
    expect(notice.said).toBe("");
    await pass(N.SAY_DELAY_MS);
    expect(notice.said).toBe("Wieder verbunden");
    N.sayNotice("");
    await pass(N.SAY_DELAY_MS);
    expect(notice.said).toBe("");
  });

  it("says only the last of texts that follow each other at once", async () => {
    N.sayNotice("eins");
    N.sayNotice("zwei");
    await pass(N.SAY_DELAY_MS);
    expect(notice.said).toBe("zwei");
  });
});

describe("in the shell", () => {
  // Each render ends with the component's onDestroy, which resets the notice: set it anew each time.
  const html = (state: Partial<typeof notice> = {}) => {
    Object.assign(notice, state);
    return render(LinkNotice).body;
  };

  it("shows nothing while there is nothing to say", () => {
    const out = html();
    expect(out).not.toContain("<div"); // no element in the page without a message
  });

  it("promises the web no downloads", () => {
    const out = html({ shown: "offline" });
    expect(out).toContain("Keine Verbindung zum Server. audium versucht es weiter …");
    expect(out).not.toContain("heruntergeladen");
    expect(out).toContain("<button");
    expect(out).toContain("Schließen");
  });

  it("speaks of the downloads once the app plays them", () => {
    useSource({ ...serverSource, kind: "offline" });
    expect(html({ shown: "offline" })).toContain("Du bist offline – es werden nur heruntergeladene Titel angezeigt und gespielt.");
  });

  it("says back again in both languages", () => {
    expect(html({ shown: "back" })).toContain("Wieder verbunden");
    setLanguage("en");
    expect(html({ shown: "back" })).toContain("Connected again");
  });

  it("keeps a mark while the server is away", () => {
    const out = html({ down: true });
    expect(out).toContain("link-mark");
    expect(out).toContain("Offline");
    expect(out).not.toContain("<button");
  });

  it("leaves nothing behind when the shell goes", () => {
    html({ shown: "offline", down: true });
    expect(notice).toMatchObject({ shown: null, down: false, said: "" });
  });
});
