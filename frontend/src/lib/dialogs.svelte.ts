// Dialogs that load when first opened (lazyRoute): every visit needs the player and the start
// page, few open the track details or a new playlist. Preloaded in the background with the pages
// (App.svelte), so they open at once and also offline.
import { lazyRoute } from "./lazyRoute.svelte";

export const trackInfoDialog = lazyRoute(() => import("./components/TrackInfo.svelte"));
export const newPlaylistDialog = lazyRoute(() => import("./components/NewPlaylist.svelte"));
/** The question before something is removed: asked rarely. */
export const confirmModal = lazyRoute(() => import("./components/ConfirmDialog.svelte"));
/** The new Rewind on the start page: one week a year, so its styles are not loaded at every start. */
export const rewindBlock = lazyRoute(() => import("./components/RewindFeature.svelte"));
/** Admins only, rarely: not preloaded, loaded when it opens. */
export const artistInfoDialog = lazyRoute(() => import("./components/ArtistDialog.svelte"));
export const albumCoverDialog = lazyRoute(() => import("./components/AlbumCover.svelte"));
/** The queue: opened by hand, so it is not part of the start. */
export const queuePanel = lazyRoute(() => import("./components/QueuePanel.svelte"));
/** The picker of the device to play on: opened by hand, so it is not part of the start. */
export const devicePickerDialog = lazyRoute(() => import("./components/DevicePicker.svelte"));
