<script lang="ts">
  // The download symbol: an arrow in a circle. While a download runs the arrow fades away and the
  // circle turns into a ring that fills as far as the download is; when it is through, a tick
  // draws itself in the circle and the symbol takes the highlight colour. Styled inline: only the
  // apps have it, the web's stylesheet stays as it is. Reduced motion is handled in app.css.
  import { RING_LENGTH, RING_WIDTH, downloadIconPhase, type DownloadIconPhase } from "../downloadProgress";

  let { phase, percent = 0, size = 24 }: { phase: DownloadIconPhase; percent?: number; size?: number } = $props();
  const view = $derived(downloadIconPhase(phase, percent));
</script>

<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="display: block; overflow: visible">
  <!-- One line width for the circle and the ring in every phase (RING_WIDTH): a thin ring hid the progress, and a circle that got thicker when through looked like a jump. While loading the circle is only the track the ring runs on. -->
  <circle
    cx="12"
    cy="12"
    r="10"
    fill="none"
    stroke={view.done ? "var(--accent)" : "currentColor"}
    stroke-width={RING_WIDTH}
    style="opacity: {view.ringShown && !view.done ? 0.35 : 1}; transition: stroke 0.3s, opacity 0.3s"
  />
  <circle
    cx="12"
    cy="12"
    r="10"
    fill="none"
    stroke="var(--accent)"
    stroke-width={RING_WIDTH}
    stroke-linecap="round"
    transform="rotate(-90 12 12)"
    stroke-dasharray={RING_LENGTH}
    stroke-dashoffset={RING_LENGTH * (1 - view.ring)}
    style="opacity: {view.ringShown ? 1 : 0}; transition: stroke-dashoffset 0.5s linear, opacity 0.2s {view.ringShown ? '0.2s' : '0s'}"
  />
  <!-- The arrow goes first (0.2 s), only then the ring comes in. -->
  <path
    d="M12 7v8M8.5 11.5L12 15l3.5-3.5"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    style="opacity: {view.arrow ? 1 : 0}; transition: opacity 0.2s {view.arrow ? '0.2s' : '0s'}"
  />
  <path
    d="M8 12.5l3 3 5-6"
    fill="none"
    stroke="var(--accent)"
    stroke-width="2.2"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-dasharray="16"
    stroke-dashoffset={view.done ? 0 : 16}
    style="transition: stroke-dashoffset 0.35s ease-out {view.done ? '0.15s' : '0s'}"
  />
</svg>
