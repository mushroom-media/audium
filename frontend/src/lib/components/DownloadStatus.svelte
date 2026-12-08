<script lang="ts">
  // On an album's or a playlist's page in the app with a server: whether it is downloaded for
  // offline (or how far), and on Android a button for it next to "play" (on a computer the "…"
  // menu has it, ticket decision). Nothing in a browser or on the device's own music.
  import type { MenuSubject } from "../ui.svelte";
  import { activeSource } from "../source.svelte";
  import { downloads } from "../downloadState.svelte";
  import { nativePlayback } from "../native";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  let { subject, key }: { subject: MenuSubject; key: string } = $props();
  const set = $derived(downloads.sets[key]);
  // All tracks came or failed: finished, with or without failures.
  const finished = $derived(!!set && set.done + set.failed >= set.tracks);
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
  <span style="font-size: 0.85rem; color: var(--text-muted); align-self: center">
    {#if set && !finished}{t("Wird heruntergeladen: {done} von {n}", { done: set.done, n: set.tracks })}{:else if set && set.failed}{t("{done} von {n} heruntergeladen, {failed} fehlgeschlagen", { done: set.done, n: set.tracks, failed: set.failed })}{:else if set}{t("Heruntergeladen")}{/if}
  </span>
  <!-- Said once at the end, not at every track (the visible count above is not a live region). -->
  <span class="sr-only" role="status">{finished ? (set!.failed ? t("{done} von {n} heruntergeladen, {failed} fehlgeschlagen", { done: set!.done, n: set!.tracks, failed: set!.failed }) : t("Heruntergeladen")) : ""}</span>
{/if}
