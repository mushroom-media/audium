<script lang="ts">
  // The column head above a track list on the desktop: "# · Titel · Album · (clock)", on the
  // rows' grid (trackColumns.ts). Styled inline, so it adds no stylesheet (the gate measures the
  // CSS). Not for screen readers: every row says its number, title and artist itself. Not on
  // phones, where the rows have no columns.
  import { t } from "../i18n.svelte";
  import { localPlayer } from "../player.svelte";
  import { DOWNLOAD_COLUMN, TRACK_COLUMNS, TRACK_COLUMNS_NO_ALBUM, TRACK_GAP, TRACK_PAD_LEFT, TRACK_PAD_RIGHT } from "../trackColumns";
  import { downloadColumnShown } from "../downloadState.svelte";
  import Icon from "./Icon.svelte";

  const downloadColumn = $derived(downloadColumnShown());

  let {
    showCover = true,
    showAlbum = true,
    albumLabel,
    actions = 2,
    inset,
    sticky = false,
  }: {
    /** As on the rows (TrackRow). */
    showCover?: boolean;
    showAlbum?: boolean;
    /** What the album column shows, when it is not the album (e.g. the year of a chart). */
    albumLabel?: string;
    /** How many buttons the rows have at their end (heart and menu: 2; remove or dislike: one more). */
    actions?: number;
    /** Margin around it, as the rows' wrapper has padding (e.g. "0 16px"). */
    inset?: string;
    /** Stays at the top of the page while the list scrolls (lists that are not a VirtualList,
     * which has a sticky place of its own: `columns`). */
    sticky?: boolean;
  } = $props();

</script>

<!-- Not in the phone layout, where the rows have no columns. -->
{#if !localPlayer.phone}
  <!-- The buttons' column gets no element: their room (36px each) is padding. Opaque when
       sticky, so the rows scrolling under it do not show through. -->
  <div
    class="track-head"
    style="display: grid; align-items: center; height: 32px; border-bottom: 1px solid var(--surface-2); color: var(--text-muted); font-size: 0.78rem; text-transform: uppercase; gap: {TRACK_GAP}; grid-template-columns: {showAlbum
      ? TRACK_COLUMNS
      : TRACK_COLUMNS_NO_ALBUM}; padding: 0 {TRACK_PAD_RIGHT + actions * 36}px 0 {TRACK_PAD_LEFT}px; margin: {inset ??
      0}{sticky ? '; position: sticky; top: 0; z-index: 2; background: var(--bg)' : ''}{downloadColumn ? `; --dl: ${DOWNLOAD_COLUMN}` : ''}"
    aria-hidden="true"
  >
    <span style:text-align="center">#</span>
    <span style:grid-column={showCover && showAlbum ? 3 : undefined}>{t("Titel|Spalte")}</span>
    {#if showAlbum}<span>{albumLabel ?? t("Album")}</span>{/if}
    {#if downloadColumn}<span style="display: grid; place-items: center" title={t("Heruntergeladen")}><Icon name="download" size={14} /></span>{/if}
    <span style:justify-self="end" title={t("Dauer")}><Icon name="jobs" size={15} /></span>
  </div>
{/if}
