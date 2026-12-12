<script lang="ts">
  // Cover grid on top of VirtualList: as many columns as fit, one virtual row per grid row.
  import type { Snippet } from "svelte";
  import type { Letter } from "../api";
  import VirtualList from "./VirtualList.svelte";
  import { t } from "../i18n.svelte";

  let {
    count,
    minCell = 168,
    gap = 20,
    textHeight = 56,
    cell,
    onrange,
    header,
    footer,
    letters,
    keep,
  }: {
    count: number;
    minCell?: number;
    gap?: number;
    textHeight?: number;
    cell: Snippet<[number]>;
    onrange?: (start: number, end: number) => void;
    header?: Snippet;
    footer?: Snippet;
    /** A-Z index by item position; mapped to grid rows here. */
    letters?: Letter[] | null;
    /** See VirtualList; the position is kept per column count. */
    keep?: string;
  } = $props();

  let width = $state(0);
  const padding = 24;
  const inner = $derived(Math.max(0, width - 2 * padding));
  const cols = $derived(Math.max(2, Math.floor((inner + gap) / (minCell + gap))));
  const cellWidth = $derived((inner - gap * (cols - 1)) / cols);
  const rowHeight = $derived(Math.max(1, Math.round(cellWidth + textHeight + gap)));
  const rows = $derived(Math.ceil(count / cols));
  const rowLetters = $derived(letters?.map((l) => ({ letter: l.letter, offset: Math.floor(l.offset / cols) })));
</script>

<div class="grid-host" style:height="100%" bind:clientWidth={width}>
  {#if width > 0}
    <VirtualList
      count={rows}
      {rowHeight}
      overscan={2}
      {header}
      {footer}
      keep={keep && `${keep}:${cols}`}
      label={t("Raster")}
      letters={rowLetters}
      onrange={(s, e) => onrange?.(s * cols, Math.min(count, e * cols))}
    >
      {#snippet row(r)}
        <div class="grid-row" style:display="grid" style:grid-template-columns="repeat({cols}, 1fr)" style:gap="{gap}px" style:padding="0 {padding}px">
          <!-- A count, not a list: the place in the row is all a cell is, a key would add nothing. -->
          <!-- eslint-disable-next-line svelte/require-each-key -->
          {#each { length: cols } as _, c}
            {#if r * cols + c < count}
              <div class="cell" style:min-width="0">{@render cell(r * cols + c)}</div>
            {/if}
          {/each}
        </div>
      {/snippet}
    </VirtualList>
  {/if}
</div>
