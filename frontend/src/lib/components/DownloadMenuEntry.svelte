<script lang="ts">
  // The "…" menu's entry for an album, a playlist or a track in the app with a server: download it
  // for offline, or take it away (lib/downloadActions.ts). Only the app build has it (ContextMenu).
  import type { MenuSubject } from "../ui.svelte";
  import { activeSource } from "../source.svelte";
  import { downloads } from "../downloadState.svelte";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  let { subject, key, size, done }: { subject: MenuSubject; key: string; size: number; done: () => void } = $props();
  const set = $derived(downloads.sets[key]);
</script>

{#if activeSource().kind === "server"}
  <!-- The subject first: closing the menu takes it away (props are read when used). -->
  <button
    role="menuitem"
    onclick={() => {
      const s = subject;
      done();
      void import("../downloadActions").then((a) => a.toggleDownload(s));
    }}
  >
    <Icon name="download" {size} />
    {#if !set}{t("Herunterladen")}{:else if set.done < set.tracks}{t("Download entfernen ({done} von {n} geladen)", {
        done: set.done,
        n: set.tracks,
      })}{:else}{t("Download entfernen")}{/if}
  </button>
  {#if set?.failed}
    <!-- Some tracks failed (the server could not send them then): try those again. -->
    <button
      role="menuitem"
      onclick={() => {
        const s = subject;
        done();
        void import("../downloadActions").then((a) => a.startDownload(s));
      }}
    >
      <Icon name="download" {size} />
      {t("Erneut versuchen ({failed} fehlgeschlagen)", { failed: set.failed })}
    </button>
  {/if}
{/if}
