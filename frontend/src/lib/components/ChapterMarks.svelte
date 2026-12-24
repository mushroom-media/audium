<script lang="ts">
  // Ticks on the seek bar where the chapters begin (the list in "now playing" says their names).
  import { chapterMarks } from "../audiobook";
  import { book } from "../book.svelte";
  import { player } from "../player.svelte";

  const marks = $derived(chapterMarks(book.chapters, player.duration));
</script>

{#if marks.length}
  <span class="marks" aria-hidden="true">
    {#each marks as left (left)}<i style:left="{left}%"></i>{/each}
  </span>
{/if}

<style>
  .marks {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  i {
    position: absolute;
    top: 50%;
    width: 2px;
    height: 10px;
    transform: translateY(-50%);
    background: var(--text-muted);
    opacity: 0.7;
  }
</style>
