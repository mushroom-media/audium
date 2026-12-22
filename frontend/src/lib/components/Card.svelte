<script lang="ts">
  // The base of every cover card: the cover (`art`), a title, a line below it and, if given, more
  // (buttons). AutoCard and the album and artist cards of "Wieder reinhören" are this card, so
  // they look, focus and react the same; they differ only in what they pass in.
  // `peek`: told when the pointer or the keyboard focus is on the card (the play button, peek.ts).
  import type { Snippet } from "svelte";
  import { peek } from "../peek";

  let {
    href,
    title,
    sub,
    art,
    children,
    onpeek = () => {},
  }: { href: string; title: string; sub: string; art: Snippet; children?: Snippet; onpeek?: (on: boolean) => void } = $props();
</script>

<a class="card" {href} use:peek={onpeek}>
  <div class="art">{@render art()}</div>
  <div class="title">{title}</div>
  <div class="sub">{sub}</div>
  {#if children}{@render children()}{/if}
</a>

<style>
  .card {
    color: inherit;
    text-decoration: none;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .art {
    position: relative;
    margin-bottom: 8px;
  }
  .title {
    font-weight: 550;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    color: var(--text-muted);
    font-size: 0.85rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
