// "Exportieren": a playlist as a file (M3U8 or CSV, made by the server: GET /playlists/{id}/export).
// The request carries the login the way api.ts sends it (cookie in the browser, token in an app),
// so the file is fetched here and handed to the browser as a download.
import { currentConnection, serverUrl } from "./api";
import { t } from "./i18n.svelte";

/** The name the server gives the file (Content-Disposition), else a plain one. */
export function downloadName(header: string | null, fallback: string): string {
  const star = header?.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* a broken escape: the plain name below */
    }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] ?? fallback;
}

/** Fetches the playlist as `format` and saves it; returns the file's name. Fails with the status. */
export async function exportPlaylist(id: number, format: "m3u8" | "csv"): Promise<string> {
  const connection = currentConnection();
  const res = await fetch(`${serverUrl()}/api/v1/playlists/${id}/export?format=${format}`, {
    credentials: connection?.token ? "omit" : "same-origin",
    headers: { "X-Requested-With": "audium", ...(connection?.token ? { Authorization: `Bearer ${connection.token}` } : {}) },
  });
  if (!res.ok) throw new Error(`export failed: ${res.status}`);
  const name = downloadName(res.headers.get("Content-Disposition"), `playlist.${format}`);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/** Exports and says how it went, for a toast. */
export async function exportAndSay(id: number, format: "m3u8" | "csv"): Promise<string> {
  try {
    return t("„{name}“ wurde exportiert.", { name: await exportPlaylist(id, format) });
  } catch {
    return t("Der Export ist fehlgeschlagen.");
  }
}
