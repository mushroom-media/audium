<script lang="ts">
  // On an album's or a playlist's page in the app with a server: whether it is downloaded for
  // offline and how far. On Android the download symbol is a button next to "play" (on a
  // computer the "…" menu has it, ticket decision) and shows the state itself: an arrow, a ring
  // that fills while it loads, a tick when through. Nothing in a browser or on the device's own
  // music. Styled inline: only the apps have it, the web's stylesheet stays as it is.
  import type { MenuSubject } from "../ui.svelte";
  import { activeSource } from "../source.svelte";
  import { downloads } from "../downloadState.svelte";
  import { downloadPercent, downloadPhase } from "../downloadProgress";
  import { nativePlayback } from "../native";
  import { t } from "../i18n.svelte";
  import DownloadIcon from "./DownloadIcon.svelte";

  let { subject, key }: { subject: MenuSubject; key: string } = $props();
  const set = $derived(downloads.sets[key]);
  // All tracks came or failed: finished, with or without failures.
  const finished = $derived(!!set && set.done + set.failed >= set.tracks);
  const percent = $derived(set ? downloadPercent(set) : 0);
  // With failures the symbol goes back to the arrow: it is not "done", and the text below says why.
  const phase = $derived(downloadPhase(set));
</script>

{#if import.meta.env.VITE_AUDIUM_APP === "1" && activeSource().kind === "server"}
  {#if nativePlayback}
    <!-- A toggle: one name, its state in aria-pressed. -->
    <button
      class="icon-btn"
      aria-pressed={!!set}
      aria-label={t("Herunterladen")}
      title={t("Herunterladen")}
      onclick={() => void import("../downloadActions").then((a) => a.toggleDownload(subject))}
    >
      <DownloadIcon {phase} {percent} />
    </button>
  {:else if set}
    <span style="display: inline-grid; place-items: center; color: var(--text-muted); align-self: center"><DownloadIcon {phase} {percent} /></span>
  {/if}
  {#if set && !finished}
    <!-- Beside the button, not in it: a button's content is not read as a progress bar. -->
    <span
      class="sr-only"
      role="progressbar"
      aria-label={t("Download")}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={percent}
      aria-valuetext={t("{percent} % heruntergeladen", { percent })}
    ></span>
  {/if}
  {#if set && set.failed}
    <span style="font-size: 0.85rem; color: var(--text-muted); align-self: center">
      {finished
        ? t("{done} von {n} heruntergeladen, {failed} fehlgeschlagen", { done: set.done, n: set.tracks, failed: set.failed })
        : t("{failed} fehlgeschlagen", { failed: set.failed })}
    </span>
  {/if}
  <!-- Said once at the end, not at every track (the ring above is not a live region). -->
  <span class="sr-only" role="status">
    {finished
      ? set!.failed
        ? t("{done} von {n} heruntergeladen, {failed} fehlgeschlagen", { done: set!.done, n: set!.tracks, failed: set!.failed })
        : t("Heruntergeladen")
      : ""}
  </span>
{/if}
