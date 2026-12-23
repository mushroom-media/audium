// What a library folder holds: music or audiobooks (the choice in Settings > Bibliothek and in the
// welcome assistant). The server decides which albums are audiobooks from it.
export type RootKind = "music" | "audiobook";

/** The value of the folder's <select>: anything but "audiobook" is music. */
export const asKind = (value: string): RootKind => (value === "audiobook" ? "audiobook" : "music");

/** The folders marked as audiobooks after `path` was set to `kind` (the list itself is not changed). */
export function withKind(audiobooks: string[], path: string, kind: RootKind): string[] {
  const rest = audiobooks.filter((p) => p !== path);
  return kind === "audiobook" ? [...rest, path] : rest;
}

/** Of the chosen folders, those marked as audiobooks (a folder deselected later does not count). */
export const chosenAudiobooks = (audiobooks: string[], selected: string[]): string[] => audiobooks.filter((p) => selected.includes(p));

/** A <select>'s change event as the callback of a choice of what the folder holds. */
export const kindPicker = (apply: (kind: RootKind) => void) => (e: { currentTarget: { value: string } }) => apply(asKind(e.currentTarget.value));

/** Body of `POST /admin/roots`. */
export const rootBody = (path: string, kind: RootKind) => ({ path, kind });

/** Body of `POST /admin/setup/complete`: the chosen folders, and which of them hold audiobooks. */
export const setupBody = (roots: string[] | null, audiobooks: string[]) => ({ roots, audiobooks: roots ? chosenAudiobooks(audiobooks, roots) : [] });
