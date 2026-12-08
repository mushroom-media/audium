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
</script>

{#if import.meta.env.VITE_AUDIUM_APP === "1" && activeSource().kind === "server"}
  {#if nativePlayback}
    <button
      class="icon-btn"
      aria-pressed={!!set}
      aria-label={set ? t("Download entfernen") : t("Herunterladen")}
      title={set ? t("Download entfernen") : t("Herunterladen")}
      onclick={() => void import("../downloadActions").then((a) => a.toggleDownload(subject))}
    >
      <Icon name="download" />
    </button>
  {/if}
  <span role="status" style="font-size: 0.85rem; color: var(--muted)">
    {#if set && set.done < set.tracks}{t("Wird heruntergeladen: {done} von {n}", { done: set.done, n: set.tracks })}{:else if set}{t("Heruntergeladen")}{/if}
  </span>
{/if}
