<script lang="ts">
  // "Alle Genres": every broad genre with all of its genres, then genres that belong to none.
  import { get, type GenreOverview } from "../lib/api";
  import AutoCard from "../lib/components/AutoCard.svelte";
  import CardGrid from "../lib/components/CardGrid.svelte";
  import Section from "../lib/components/Section.svelte";
  import DiscoverSkeleton from "../lib/components/DiscoverSkeleton.svelte";
  import GenreTile from "../lib/components/GenreTile.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { recallEntry, rememberEntry } from "../lib/router.svelte";
  import { t } from "../lib/i18n.svelte";

  let overview = $state<GenreOverview | null>(recallEntry("genres") ?? null);
  $effect(() => {
    const ctrl = new AbortController();
    get<GenreOverview>("/discover/genres", undefined, ctrl.signal)
      .then((o) => {
        overview = o;
        rememberEntry("genres", o);
      })
      .catch(() => {});
    return () => ctrl.abort();
  });
</script>

<div class="page" use:keepScroll>
  <div class="toolbar"><h1 use:pageTitle={t("Alle Genres")}>{t("Alle Genres")}</h1></div>

  {#if overview === null}
    <DiscoverSkeleton tiles />
  {:else if !overview.families.length && !overview.others.length}
    <p class="empty">{t("Noch keine Genres. Sie erscheinen nach dem ersten Scan, sobald ein Genre mindestens 30 Titel hat.")}</p>
  {:else}
    {#each overview.families as f (f.name)}
      <Section title={f.name}>
        <CardGrid start wide>
          <GenreTile playlist={f.playlist} label={t("Alles aus {name}", { name: f.name })} />
          {#each f.genres as g (g.id)}<AutoCard playlist={g} />{/each}
        </CardGrid>
      </Section>
    {/each}
    {#if overview.others.length}
      <Section title={t("Weitere Genres")}>
        <CardGrid start wide>
          {#each overview.others as g (g.id)}<AutoCard playlist={g} />{/each}
        </CardGrid>
      </Section>
    {/if}
  {/if}
</div>

<style>
  .page {
    padding-bottom: 32px;
  }
</style>
