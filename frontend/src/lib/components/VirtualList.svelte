<script lang="ts">
  // Renders only the rows in view (+ overscan). Rows have a fixed height, so the scroll
  // position maps directly to an index and the scrollbar covers the whole list, however long.
  import { untrack, type Snippet } from "svelte";
  import type { Letter } from "../api";
  import { recallScroll, rememberScroll } from "../router.svelte";
  import LetterIndex from "./LetterIndex.svelte";
  import ScrollHandle from "./ScrollHandle.svelte";
  import { needsHandle } from "../scrollHandle";

  // Short lists scroll fine without an A-Z index.
  const MIN_INDEXED_ROWS = 100;

  let {
    count,
    rowHeight,
    overscan = 6,
    row,
    onrange,
    header,
    columns,
    footer,
    label = "Liste",
    letters,
    keep,
  }: {
    count: number;
    rowHeight: number;
    overscan?: number;
    row: Snippet<[number]>;
    onrange?: (start: number, end: number) => void;
    header?: Snippet;
    /** Below the header, staying at the top while the list scrolls: the column head (TrackListHead). */
    columns?: Snippet;
    /** Below the last row, scrolling with the list. */
    footer?: Snippet;
    label?: string;
    /** A-Z index: the row each initial starts at (alphabetically sorted lists only). */
    letters?: Letter[] | null;
    /** Remember the scroll position under this id, to come back to it with "back". */
    keep?: string;
  } = $props();

  let scroller: HTMLDivElement;
  let scrollTop = $state(0);
  let viewport = $state(800);
  let headerHeight = $state(0);
  let columnsHeight = $state(0);
  // Where the rows start below the top of the scrolled content.
  const top = $derived(headerHeight + columnsHeight);

  // The first row in view is the one right below the sticky column head, which covers the top
  // of the viewport: the rows above it are hidden, not shown.
  const listTop = $derived(Math.max(0, scrollTop - headerHeight));
  const start = $derived(Math.max(0, Math.floor(listTop / rowHeight) - overscan));
  const end = $derived(Math.min(count, Math.ceil((listTop + viewport - columnsHeight) / rowHeight) + overscan));
  const total = $derived(top + count * rowHeight);
  const indexed = $derived(!!letters && letters.length > 1 && count >= MIN_INDEXED_ROWS);
  const indices = $derived(Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i));

  $effect(() => {
    onrange?.(start, end);
  });

  // Back on the page: scroll to where it was once the list is long enough (it loads after mounting).
  let restore = untrack(() => (keep ? recallScroll(keep) : 0));
  $effect(() => {
    void count;
    void top;
    if (!restore || scroller.scrollHeight - scroller.clientHeight < restore) return;
    scroller.scrollTop = restore;
    restore = 0;
  });

  function onScroll() {
    scrollTop = scroller.scrollTop;
    if (keep) rememberScroll(keep, scrollTop);
  }

  export function scrollToIndex(index: number) {
    scroller.scrollTop = headerHeight + index * rowHeight; // the row right below the column head
  }
</script>

<div class="host">
  <div
    class="scroller"
    bind:this={scroller}
    bind:clientHeight={viewport}
    style:--columns-h="{columnsHeight}px"
    onscroll={onScroll}
    onpointerdown={() => (restore = 0)}
    role="presentation"
  >
    {#if header}
      <div bind:clientHeight={headerHeight}>{@render header()}</div>
    {/if}
    {#if columns}
      <!-- Opaque, so the rows scrolling under it do not show through (inline: no stylesheet for it). -->
      <div class="columns" style="position: sticky; top: 0; z-index: 2; background: var(--bg)" bind:clientHeight={columnsHeight}>{@render columns()}</div>
    {/if}
    <!-- The list role sits here, not on the scroller: the header above holds headings and buttons. -->
    <div class="spacer" role="list" aria-label={label} style:height="{count * rowHeight}px">
      {#each indices as i (i)}
        <div class="row" role="listitem" style:transform="translateY({i * rowHeight}px)" style:height="{rowHeight}px">
          {@render row(i)}
        </div>
      {/each}
    </div>
    {#if footer}{@render footer()}{/if}
  </div>
  {#if indexed && letters}
    <LetterIndex {letters} current={Math.floor(listTop / rowHeight)} onjump={scrollToIndex} />
  {/if}
  {#if needsHandle(total, viewport)}
    <ScrollHandle {scrollTop} {total} {viewport} clear={indexed} onseek={(y) => (scroller.scrollTop = y)} />
  {/if}
</div>

<style>
  .host {
    position: relative;
    height: 100%;
  }
  .scroller {
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    contain: strict;
  }
  .spacer {
    position: relative;
  }
  .row {
    position: absolute;
    inset: 0 0 auto 0;
    will-change: transform;
  }
</style>
