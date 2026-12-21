<script lang="ts">
  // The grid of cards or tiles under a Section, the same on every page: as many columns as fit
  // (`min` = the narrowest column), two on a phone. `sideways`: one row that scrolls to the side
  // ("phone": only on a phone). `start`: cards of different height do not stretch. `wide`: a
  // broad genre's tile spans two columns. `room`: space below (the start page).
  // `scrollKey` remembers the scroll position of a sideways row (keepScroll.ts).
  import type { Snippet } from "svelte";
  import { keepScroll } from "../keepScroll";

  let {
    min = 160,
    gap = 20,
    phoneGap = 14,
    sideways = false,
    start = false,
    wide = false,
    room = false,
    scrollKey,
    busy,
    children,
  }: {
    min?: number;
    gap?: number;
    phoneGap?: number;
    sideways?: boolean | "phone";
    start?: boolean;
    wide?: boolean;
    room?: boolean;
    scrollKey?: string;
    busy?: boolean;
    children: Snippet;
  } = $props();
  let node: HTMLElement;
  $effect(() => {
    if (scrollKey) return keepScroll(node, scrollKey).destroy;
  });
</script>

<div
  class="grid {sideways === true ? 'always' : sideways ? 'phone-row' : ''} {start ? 'start' : ''} {wide ? 'wide' : ''} {room ? 'room' : ''}"
  style="--min:{min}px;--gap:{gap}px;--phone-gap:{phoneGap}px"
  aria-busy={busy}
  bind:this={node}
>
  {@render children()}
</div>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--min), 1fr));
    gap: var(--gap);
    padding: 0 24px;
  }
  .room {
    padding-bottom: 24px;
  }
  .start {
    align-items: start;
  }
  .wide :global(.tile) {
    grid-column: span 2;
  }
  /* One row that scrolls sideways; room below for the scrollbar (in the Linux app, WebKitGTK, it
     lies over the content). */
  .always {
    grid-template-columns: none;
    grid-auto-flow: column;
    grid-auto-columns: var(--min);
    padding-bottom: 16px;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  @media (max-width: 560px) {
    .grid {
      grid-template-columns: repeat(2, 1fr);
      gap: var(--phone-gap);
      padding: 0 16px;
    }
    .room {
      padding-bottom: 20px;
    }
    .always,
    .phone-row {
      grid-template-columns: none;
      grid-auto-flow: column;
      grid-auto-columns: 42%;
      padding-bottom: 6px;
      overflow-x: auto;
      scrollbar-width: thin;
    }
  }
</style>
