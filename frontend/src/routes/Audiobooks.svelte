<script lang="ts">
  // Hörbücher: the books that were started (continue where you left off) and all of them.
  import { untrack } from "svelte";
  import AlbumCard from "../lib/components/AlbumCard.svelte";
  import CardGrid from "../lib/components/CardGrid.svelte";
  import ContinueCard from "../lib/components/ContinueCard.svelte";
  import Section from "../lib/components/Section.svelte";
  import { Books } from "../lib/books.svelte";
  import { t } from "../lib/i18n.svelte";
  import { keepScroll } from "../lib/keepScroll";

  const books = new Books();

  // Once: loadMore reads the list it extends, which must not make the effect run again.
  $effect(() => {
    const ctrl = new AbortController();
    untrack(() => {
      void books.loadStarted(ctrl.signal);
      void books.loadMore(ctrl.signal);
    });
    return () => ctrl.abort();
  });
</script>

<div class="page" use:keepScroll>
  <div class="toolbar"><h1>{t("Hörbücher")}</h1></div>

  {#if books.started?.length}
    <Section title={t("Weiterhören")} dense>
      <CardGrid min={168} room>
        {#each books.started as item (item.album.id)}<ContinueCard {item} />{/each}
      </CardGrid>
    </Section>
  {/if}

  <Section title={books.started?.length ? t("Alle Hörbücher") : ""} dense>
    <CardGrid min={168} room busy={books.total === null}>
      {#each books.items as album (album.id)}<AlbumCard {album} />{/each}
    </CardGrid>
    {#if books.total === 0}
      <p class="empty">{t("Noch keine Hörbücher. Ein Bibliotheksordner kann in den Einstellungen als Hörbücher-Ordner festgelegt werden.")}</p>
    {/if}
    {#if books.failed}<p class="empty" role="alert">{t("Die Hörbücher konnten nicht geladen werden.")}</p>{/if}
    {#if books.more}<button class="btn" onclick={() => books.loadMore()} disabled={books.loading}>{t("Mehr laden")}</button>{/if}
  </Section>
</div>

<style>
  .empty {
    padding: 0 24px;
    color: var(--text-muted);
  }
  .btn {
    margin: 0 24px 24px;
  }
</style>
