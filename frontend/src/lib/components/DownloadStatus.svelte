<script lang="ts">
  // On an album's or a playlist's page in the app with a server: whether it is downloaded for
  // offline (or how far, as a filling ring), and on Android a button for it next to "play" (on a
  // computer the "…" menu has it, ticket decision). Nothing in a browser or on the device's own
  // music. Styled inline: only the apps have it, the web's stylesheet stays as it is.
  import type { MenuSubject } from "../ui.svelte";
  import { activeSource } from "../source.svelte";
  import { downloads } from "../downloadState.svelte";
  import { downloadPercent } from "../downloadProgress";
  import { nativePlayback } from "../native";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  let { subject, key }: { subject: MenuSubject; key: string } = $props();
  const set = $derived(downloads.sets[key]);
  // All tracks came or failed: finished, with or without failures.
  const finished = $derived(!!set && set.done + set.failed >= set.tracks);
  const percent = $derived(set ? downloadPercent(set) : 0);
  // The ring: a circle of radius 9 (circumference 2π·9), drawn as far as the share that is done.
  const RING = 2 * Math.PI * 9;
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
      <Icon name="download" />
    </button>
  {/if}
  <span style="display: inline-flex; align-items: center; gap: 6px; font-size: 0.85rem; color: var(--text-muted); align-self: center">
    {#if set && !finished}
      <span
        role="progressbar"
        aria-label={t("Download")}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={percent}
        aria-valuetext={t("{percent} % heruntergeladen", { percent })}
        style="display: inline-flex; align-items: center; gap: 6px"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="none" stroke="var(--surface-2)" stroke-width="3" />
          <circle
            cx="12"
            cy="12"
            r="9"
            fill="none"
            stroke="var(--accent)"
            stroke-width="3"
            stroke-linecap="round"
            transform="rotate(-90 12 12)"
            stroke-dasharray={RING}
            stroke-dashoffset={RING * (1 - percent / 100)}
          />
        </svg>
        <span aria-hidden="true" style="font-variant-numeric: tabular-nums">{percent} %</span>
      </span>
      {#if set.failed}<span>{t("{failed} fehlgeschlagen", { failed: set.failed })}</span>{/if}
    {:else if set && set.failed}{t("{done} von {n} heruntergeladen, {failed} fehlgeschlagen", {
        done: set.done,
        n: set.tracks,
        failed: set.failed,
      })}{:else if set}<Icon name="download" size={16} /> {t("Heruntergeladen")}{/if}
  </span>
  <!-- Said once at the end, not at every track (the ring above is not a live region). -->
  <span class="sr-only" role="status">
    {finished
      ? set!.failed
        ? t("{done} von {n} heruntergeladen, {failed} fehlgeschlagen", { done: set!.done, n: set!.tracks, failed: set!.failed })
        : t("Heruntergeladen")
      : ""}
  </span>
{/if}
