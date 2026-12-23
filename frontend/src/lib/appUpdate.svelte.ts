// Updates of the desktop app (app/src-tauri/src/update.rs). The app downloads a new version in
// the background. Windows installs it when the app is closed; macOS and Linux install it right
// away, for the next start. Here the hint for that, "restart now", and the check by hand in
// Settings > About. Nothing of this exists in the browser.
import { isApp } from "./api";
import { restartNow, saveRestore, type Restore } from "./idleRestart";

/** "on-close" (Windows), "next-start" (macOS, Linux AppImage), "manual": the app cannot replace
 * itself (a .deb package, a Mac app not in a folder of the user's), so new versions only come
 * from the download page. */
export type AppUpdateMode = "on-close" | "next-start" | "manual";

/** The desktop app's releases (tags app-v*, see .github/workflows/app.yml); "latest" on GitHub
 * stays the server's release, so this lists the app releases instead. */
export const APP_DOWNLOADS = "https://github.com/mushroom-media/audium/releases?q=app-v&expanded=true";

export const appUpdate = $state<{
  /** Downloaded and ready to install (Windows), or installed for the next start. */
  version: string | null;
  /** The running app's version; set only in the desktop app. */
  current: string | null;
  /** How it updates itself; null until known, and on phones. */
  mode: AppUpdateMode | null;
  installing: boolean;
  /** A check by hand runs (and downloads, if there is something new). */
  checking: boolean;
  /** Bytes of the download under way, from the check by hand or the one in the background. */
  progress: { downloaded: number; total: number | null } | null;
  /** How the last check by hand ended. */
  result: "latest" | "failed" | null;
  /** This start is the first one after an update to this version: a short notice says so. */
  updatedTo: string | null;
}>({
  version: null,
  current: null,
  mode: null,
  installing: false,
  checking: false,
  progress: null,
  result: null,
  updatedTo: null,
});

/** The release notes of one app version on GitHub. */
export const appReleaseUrl = (version: string) => `https://github.com/mushroom-media/audium/releases/tag/app-v${version}`;

/** The app version of the last start, to notice an update (not on the very first start). */
const LAST_VERSION = "audium.appVersion";

/** -1, 0 or 1 for versions like "0.1.3"; parts that are not numbers count as 0. */
function compareVersions(a: string, b: string) {
  const pa = a.split(/[.+-]/).map((p) => Number(p) || 0);
  const pb = b.split(/[.+-]/).map((p) => Number(p) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

function noticeUpdate(current: string) {
  try {
    const last = localStorage.getItem(LAST_VERSION);
    localStorage.setItem(LAST_VERSION, current);
    if (last && compareVersions(current, last) > 0) appUpdate.updatedTo = current;
  } catch {
    /* no storage: no notice */
  }
}

let started = false;

export function watchAppUpdate() {
  if (import.meta.env.VITE_AUDIUM_APP !== "1" || !isApp || started) return; // the constant first: the web build leaves out the Tauri API
  started = true;
  Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event"), import("@tauri-apps/api/app")])
    .then(async ([{ invoke }, { listen }, { getVersion }]) => {
      const mode = await invoke<AppUpdateMode>("update_mode");
      noticeUpdate(await getVersion());
      if (mode === "manual") {
        appUpdate.current = await getVersion();
        appUpdate.mode = mode;
        return;
      }
      await listen<string>("update-ready", (e) => {
        appUpdate.version = e.payload;
        appUpdate.progress = null;
      });
      await listen<{ downloaded: number; total: number | null }>("update-progress", (e) => {
        if (!appUpdate.version) appUpdate.progress = e.payload;
      });
      appUpdate.version = (await invoke<string | null>("update_ready")) ?? appUpdate.version;
      appUpdate.current = await getVersion();
      appUpdate.mode = mode;
    })
    .catch(() => {
      /* not inside Tauri, or an app without updates (phones) */
    });
}

/** Tries again after a failed check by hand: GitHub often does not answer on the first try. The
 * wait before try n+1 is 2 s, 4 s, 8 s, ...; "Searching ..." stays on screen meanwhile. */
export const CHECK_RETRIES = 5;
export const CHECK_RETRY_BASE_MS = 2000;

/** "Check for updates": asks GitHub now and downloads a newer version right away. */
export async function checkForAppUpdate() {
  if (import.meta.env.VITE_AUDIUM_APP !== "1" || appUpdate.checking || appUpdate.version || appUpdate.mode === "manual") return;
  appUpdate.checking = true;
  appUpdate.result = null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    for (let retry = 0; ; retry++) {
      try {
        const version = await invoke<string | null>("update_check");
        if (version) appUpdate.version = version;
        else appUpdate.result = "latest";
        break;
      } catch (err) {
        if (retry >= CHECK_RETRIES) throw err;
        await new Promise((r) => setTimeout(r, CHECK_RETRY_BASE_MS * 2 ** retry));
      }
    }
  } catch {
    appUpdate.result = "failed";
  } finally {
    appUpdate.checking = false;
    appUpdate.progress = null;
  }
}

/** Installs the waiting update and starts the new version. Returns only if that failed. */
export async function restartForUpdate() {
  if (import.meta.env.VITE_AUDIUM_APP !== "1" || appUpdate.installing) return;
  appUpdate.installing = true;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("update_now");
  } finally {
    appUpdate.installing = false;
  }
}

/** What the idle restart needs to know of the rest of the app (App.svelte). */
export interface IdleProbe {
  playing: () => boolean;
  /** The page and what is open on it, to come back to after the restart. */
  place: () => Restore;
  /** Saves what the app keeps in storage (the queue) before it goes. */
  save: () => void;
}

const CHECK_IDLE_MS = 60_000;

/** Restarts into a ready update once the app has not been used for a while (idleRestart.ts). */
export function watchIdleRestart(probe: IdleProbe) {
  if (import.meta.env.VITE_AUDIUM_APP !== "1" || !isApp) return; // the web build leaves this out
  let lastUse = Date.now();
  let failed = false;
  const used = () => (lastUse = Date.now());
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) addEventListener(type, used, { capture: true, passive: true });
  setInterval(() => {
    if (probe.playing()) used();
    const active = document.activeElement;
    const state = {
      updateReady: !!appUpdate.version && !appUpdate.installing && appUpdate.mode !== "manual",
      playing: probe.playing(),
      focused: document.hasFocus(),
      // Not "now playing" (.np): a view, not a dialog with input to lose.
      dialogOpen: !!document.querySelector("dialog[open], [role=dialog]:not(.np), [role=alertdialog]"),
      typing: !!active && (active.matches("input, textarea, select") || (active as HTMLElement).isContentEditable),
      idleMs: Date.now() - lastUse,
    };
    if (failed || !restartNow(state)) return;
    saveRestore(probe.place());
    probe.save();
    appUpdate.installing = true;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("update_idle_restart"))
      .catch(() => {
        // Not restarted (the installer did not start): no more tries by itself in this session,
        // so a failing installer does not hide and show the window every half hour.
        failed = true;
      })
      .finally(() => (appUpdate.installing = false));
  }, CHECK_IDLE_MS);
}
