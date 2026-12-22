<script lang="ts">
  // The dialog of an artist's menu that opens: "Info" (ArtistInfo.svelte), or with `image` the one for
  // the picture of the artist (ArtistImage.svelte, admins only). One file so that the start of the app
  // knows one dialog less (Overlays.svelte loads this when it opens).
  import ArtistImage from "./ArtistImage.svelte";
  import ArtistInfo from "./ArtistInfo.svelte";

  let { artist, onclose }: { artist: { id: number; name: string; image?: boolean }; onclose: () => void } = $props();
</script>

{#if artist.image}
  <ArtistImage {artist} {onclose} />
{:else}
  <ArtistInfo {artist} {onclose} />
{/if}
