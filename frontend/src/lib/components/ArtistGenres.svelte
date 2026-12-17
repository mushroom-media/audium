<script lang="ts">
  // The most voted genres of an artist at MusicBrainz (only if the admin asked for them, Einstellungen >
  // Schnittstellen). A genre audium has a page for links there; any other is plain text. The names are
  // MusicBrainz's own, so they are not translated.
  import type { ArtistGenre } from "../api";
  import { href } from "../router.svelte";
  import { t } from "../i18n.svelte";

  let { genres }: { genres: ArtistGenre[] } = $props();
</script>

{#if genres.length}
  <ul class="genres" aria-label={t("Genres laut MusicBrainz")}>
    {#each genres as g (g.name)}
      <li>
        {#if g.auto_id != null}
          <a class="chip" href={href(`/discover/${g.auto_id}`)}>{g.name}</a>
        {:else}
          <span class="chip">{g.name}</span>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .genres {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0 0 14px;
    padding: 0;
    list-style: none;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 2px 10px;
    border-radius: 12px;
    background: var(--surface-1);
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  a.chip {
    color: var(--text);
    text-decoration: none;
  }
  a.chip:hover {
    background: var(--surface-2);
  }
</style>
