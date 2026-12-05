<script lang="ts">
  // The column head above a track list on the desktop: "# · Titel · Album · (clock)", on the
  // rows' grid (trackColumns.ts). Styled inline, so it adds no stylesheet (the gate measures the
  // CSS). Not for screen readers: every row says its number, title and artist itself. Not on
  // phones, where the rows have no columns.
  import { MediaQuery } from "svelte/reactivity";
  import { t } from "../i18n.svelte";
  import { TRACK_COLUMNS, TRACK_COLUMNS_NO_ALBUM, TRACK_GAP, TRACK_PAD_LEFT, TRACK_PAD_RIGHT } from "../trackColumns";
  import Icon from "./Icon.svelte";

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

  // The phone layout starts at 860px (as in App.svelte); there the rows have no columns.
  const wide = new MediaQuery("min-width: 861px");
</script>

{#if wide.current}
  <!-- The buttons' column gets no element: their room (36px each) is padding. Opaque when
       sticky, so the rows scrolling under it do not show through. -->
  <div
    class="track-head"
    style:display="grid"
    style:grid-template-columns={showAlbum ? TRACK_COLUMNS : TRACK_COLUMNS_NO_ALBUM}
    style:gap={TRACK_GAP}
    style:align-items="center"
    style:height="32px"
    style:padding="0 {TRACK_PAD_RIGHT + actions * 36}px 0 {TRACK_PAD_LEFT}px"
    style:margin={inset}
    style:border-bottom="1px solid var(--surface-2)"
    style:color="var(--text-muted)"
    style:font-size="0.78rem"
    style:text-transform="uppercase"
    style:position={sticky ? "sticky" : undefined}
    style:top={sticky ? 0 : undefined}
    style:z-index={sticky ? 2 : undefined}
    style:background={sticky ? "var(--bg)" : undefined}
    aria-hidden="true"
  >
    <span style:text-align="center">#</span>
    <span style:grid-column={showCover && showAlbum ? 3 : undefined}>{t("Titel|Spalte")}</span>
    {#if showAlbum}<span>{albumLabel ?? t("Album")}</span>{/if}
    <span style:justify-self="end" title={t("Dauer")}><Icon name="jobs" size={15} /></span>
  </div>
{/if}
