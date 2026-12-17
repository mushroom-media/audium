// The app without a server: the user picks a music folder, the scan starts, the library fills
// while it runs (lib/localSource.ts). Used by the sign-in page and by the welcome assistant, so
// both go the same way.
import { navigate } from "./router.svelte";
import { msg } from "./i18n.svelte";
import { folderError, local, mayReadMusic, setUsesDevice } from "./localSource";
import { player } from "./player.svelte";
import { loadSession } from "./session.svelte";

/** `problem` is a text to translate, or empty when the user only closed the folder dialog. */
export type DeviceStart = { started: true } | { started: false; problem: string };

export async function startDevice(): Promise<DeviceStart> {
  // The constant: the web build leaves the local source out (it never plays from a device).
  if (import.meta.env.VITE_AUDIUM_APP !== "1") return { started: false, problem: "" };
  try {
    if (!(await mayReadMusic())) {
      return { started: false, problem: msg("Ohne Zugriff auf Musik und Audio kann audium deine Musik nicht lesen.") };
    }
    // Folders chosen before (the app was on the device's music, then on a server): straight back
    // to them, the library is there. A scan brings it up to date.
    if (!(await local<unknown[]>("roots")).length) {
      const folder = await local<string | null>("pick_folder");
      if (!folder) return { started: false, problem: "" };
      await local("add_root", { path: folder });
    }
    await local("scan");
    player.forgetQueue(); // a server's queue: its ids mean other songs here
    setUsesDevice(true);
    await loadSession();
    navigate("/", { replace: true });
    return { started: true };
  } catch (err) {
    setUsesDevice(false);
    return { started: false, problem: folderError(err) };
  }
}
