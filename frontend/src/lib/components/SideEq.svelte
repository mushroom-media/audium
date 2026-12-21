<script lang="ts">
  // The sidebar's mark for the list that plays: three bars (still when paused) and a text for screen
  // readers, so the state is not told by the picture alone. Nothing after a playback error.
  import { player } from "../player.svelte";
  import { listState } from "../playingRow";
  import { t } from "../i18n.svelte";

  let { ref }: { ref: string } = $props();
  const st = $derived(listState({ ref: player.source?.ref, playing: player.playing, error: player.error }, ref));
</script>

{#if st}<span class="pl-eq" class:still={st === "paused"} aria-hidden="true"><i></i><i></i><i></i></span><span class="sr-only">
    {st === "playing" ? t("spielt gerade") : t("pausiert")}
  </span>{/if}

<style>
  .pl-eq {
    display: inline-flex;
    gap: 2px;
    align-items: flex-end;
    height: 14px;
  }
  .pl-eq i {
    width: 3px;
    height: 14px;
    background: var(--accent);
    transform-origin: bottom;
    animation: pl-eq 0.9s ease-in-out infinite alternate;
  }
  .pl-eq i:nth-child(2) {
    animation-delay: -0.3s;
  }
  .pl-eq i:nth-child(3) {
    animation-delay: -0.6s;
  }
  .pl-eq.still i {
    animation: none;
    transform: scaleY(0.4);
  }
  @keyframes pl-eq {
    from {
      transform: scaleY(0.21);
    }
  }
</style>
