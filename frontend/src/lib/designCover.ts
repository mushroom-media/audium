// A playlist's built-in cover design together with its drawn image. The web UI draws the designs
// itself, but Subsonic apps cannot: they get the image the owner's browser draws and sends along
// with the design's number (ticket "Eingebaute Cover-Designs in Subsonic-Apps").
import { post, put, type Playlist } from "./api";

/** Saves design `n` as the cover of playlist `id`: with its drawn `image` on a server, as the
 * number only on the device (which keeps pictures its own way). */
export function chooseDesign(id: number, n: number, image: Blob | null): Promise<Playlist> {
  if (!image) return put<Playlist>(`/playlists/${id}/cover`, { preset: n });
  return post<Playlist>(`/playlists/${id}/cover?preset=${n}`, image);
}

/** Sends the image of a design chosen before the server kept images for designs, if `p` is the
 * owner's and lacks it. `shown` gets the updated playlist. A failure is
 * ignored: it is only a nicety for other apps, the web UI draws the design itself. */
export async function backfillDesign(
  p: Playlist,
  onDevice: boolean,
  demo: boolean,
  draw: (n: number) => Promise<Blob>,
  shown: (done: Playlist) => void,
): Promise<void> {
  if (p.role !== "owner" || !p.cover_preset || p.cover || onDevice || demo) return;
  try {
    shown(await chooseDesign(p.id, p.cover_preset, await draw(p.cover_preset)));
  } catch {
    // Nothing to tell the owner.
  }
}
