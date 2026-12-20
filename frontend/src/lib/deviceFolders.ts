// Adding a music folder of this device: the permission to read music, the folder dialog, the
// folder into the library. The start without a server (deviceStart.ts) and the settings page
// (routes/settings/DeviceMusic.svelte) go the same way.
import { msg } from "./i18n.svelte";
import { folderError, local, mayReadMusic, pickFolder } from "./localSource";

/** `problem` is a text to translate, or empty when the user only closed the folder dialog. */
export type FolderAdded = { added: true } | { added: false; problem: string };

/** The page's button: adds a folder, then `scan` follows. Answers the text to show when nothing
 * was added (a problem to translate; empty when the dialog was only closed), else nothing. */
export async function addAndScan(scan: () => Promise<unknown>): Promise<string | undefined> {
  const added = await addFolder();
  if (!added.added) return added.problem;
  await scan();
}

export async function addFolder(): Promise<FolderAdded> {
  try {
    if (!(await mayReadMusic())) {
      return { added: false, problem: msg("Ohne Zugriff auf Musik und Audio kann audium deine Musik nicht lesen.") };
    }
    const folder = await pickFolder();
    if (!folder) return { added: false, problem: "" };
    await local("add_root", { path: folder });
    return { added: true };
  } catch (err) {
    return { added: false, problem: folderError(err) };
  }
}
