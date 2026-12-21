// English texts of the playlist export (the entries of a playlist's "…" menu). Apart from en.ts because the
// playlist page loads later, and apart from en.playlistImport.ts so that each page's own chunk holds its texts
// (a file both pages import would be a chunk of its own that the start of the app has to list).
import { en } from "./en";

export const enPlaylistExport: Record<string, string> = {
  "Exportieren (M3U8)": "Export (M3U8)",
  "Exportieren (CSV)": "Export (CSV)",
  "Der Export ist fehlgeschlagen.": "The export failed.",
  "„{name}“ wurde exportiert.": "“{name}” was exported.",
};

Object.assign(en, enPlaylistExport);
