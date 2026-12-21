<script lang="ts">
  // The entries of one kind in the review of an import ("Nicht gefunden", "Sicher gefunden"). It is only
  // rendered once the list is opened: a file can have thousands of entries.
  import { credit, type ImportEntry } from "../playlistImport";

  let { entries, label }: { entries: ImportEntry[]; label: string } = $props();
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<ul class="tracks" tabindex="0" aria-label={label}>
  {#each entries as entry, i (i)}
    <li><span class="what"><span class="title">{credit(entry.track ?? entry)}</span></span></li>
  {/each}
</ul>
