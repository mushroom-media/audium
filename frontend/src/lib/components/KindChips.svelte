<script lang="ts">
  // Alles | Musik | Hörbücher on the start page, remembered per user (settings home_kind).
  import { HOME_KINDS, chipPicks } from "../audiobookUi";
  import { t } from "../i18n.svelte";
  import { session } from "../session.svelte";
</script>

<div class="chips" role="group" aria-label={t("Anzeigen")}>
  {#each HOME_KINDS as c (c.kind)}
    <button class="chip" class:on={session.settings.home_kind === c.kind} aria-pressed={session.settings.home_kind === c.kind} onclick={chipPicks(c.kind)}>
      {t(c.label)}
    </button>
  {/each}
</div>

<style>
  .chips {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    padding: 0 24px 8px;
  }
  .chip {
    height: 32px;
    padding: 0 14px;
    border: 0;
    border-radius: 16px;
    background: var(--surface-1);
    color: var(--text-muted);
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .chip:hover {
    color: var(--text);
  }
  .chip.on {
    background: var(--text);
    color: var(--surface-0);
  }
</style>
