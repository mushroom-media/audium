<script lang="ts">
  import type { Track } from "../api";
  import { href } from "../router.svelte";

  // `onfollow`: after a click on one of the links, e.g. to close the dialog they are in
  let { track, link = true, onfollow }: { track: Track; link?: boolean; onfollow?: () => void } = $props();

  const list = $derived(track.artists?.length ? track.artists : [{ id: track.artist_id, name: track.artist }]);
</script>

{#each list as a, i (a.id)}{i ? ", " : ""}{#if link}<a href={href(`/artists/${a.id}`)} onclick={onfollow}>{a.name}</a>{:else}{a.name}{/if}{/each}

<style>
  a {
    color: inherit;
    text-decoration: none;
    /* a hit area of 24 px in height (WCAG 2.5.8) without changing the line */
    padding-block: 5px;
  }
  a:hover {
    color: var(--text);
    text-decoration: underline;
  }
</style>
