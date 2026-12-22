<script lang="ts">
  // The sound wave in place of the cover (soundBars.ts). Loaded on its own, only once it is shown.
  import { onMount } from "svelte";
  import { player } from "../player.svelte";
  import { SoundBars } from "../soundBars";

  let canvas = $state<HTMLCanvasElement>();
  let bars: SoundBars | null = null;

  onMount(() => {
    if (!canvas) return;
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    bars = new SoundBars(canvas, reduced);
    bars.connect(player.webGraph());
    return () => bars?.destroy();
  });

  // The context may only start with a touch of the user: connect again when playing starts.
  $effect(() => {
    const playing = player.playing;
    if (playing) bars?.connect(player.webGraph());
    bars?.setPlaying(playing);
  });
</script>

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
