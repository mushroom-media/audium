// Dialogs that load when first opened (lazyRoute): every visit needs the player and the start
// page, few open the track details or a new playlist. Preloaded in the background with the pages
// (App.svelte), so they open at once and also offline.
import { lazyRoute } from "./lazyRoute.svelte";

export const trackInfoDialog = lazyRoute(() => import("./components/TrackInfo.svelte"));
export const newPlaylistDialog = lazyRoute(() => import("./components/NewPlaylist.svelte"));
/** Admins only, rarely: not preloaded, loaded when it opens. */
export const artistInfoDialog = lazyRoute(() => import("./components/ArtistInfo.svelte"));
export const albumCoverDialog = lazyRoute(() => import("./components/AlbumCover.svelte"));
