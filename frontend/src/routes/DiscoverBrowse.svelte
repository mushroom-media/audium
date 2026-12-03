<script lang="ts">
  // An overview page of Entdecken: all playlists of a section ("/discover/group/charts") or of a
  // way in ("/discover/country/de", "/discover/decade/1980", "/discover/genre/pop"). Which ones
  // belong where comes from their keys (lib/discoverGroups.ts); there is no endpoint of its own.
  import { get, type AutoPlaylist } from "../lib/api";
  import AutoCard from "../lib/components/AutoCard.svelte";
  import { GROUPS, facetLists, facetTitle, suggested } from "../lib/discoverGroups";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { href, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { locale, msg, t, tn } from "../lib/i18n.svelte";

  let { kind, value }: { kind: string; value: string } = $props();
  // The same list as Entdecken: coming from there, the page is there at once.
  let lists = $state<AutoPlaylist[] | null>(recallEntry("discover:lists") ?? null);
  let failed = $state(false);

  $effect(() => {
    const ctrl = new AbortController();
    get<AutoPlaylist[]>("/autoplaylists", undefined, ctrl.signal).then(
      (l) => {
        lists = l.filter((a) => (a.status ?? "published") === "published");
        rememberEntry("discover:lists", lists);
      },
      (e) => {
        if (e.name !== "AbortError") failed = true;
      },
    );
    return () => ctrl.abort();
  });

  // Like Entdecken: lists out of their season are not suggested here either (search finds them).
  const offered = $derived(lists ? suggested(lists) : null);
  const title = $derived(facetTitle(kind, value, offered ?? [], locale()));
  const found = $derived(offered ? facetLists(kind, value, offered) : []);
  // A way in shows its playlists by section (a decade: its charts, the decade, its genres).
  const sections = $derived(
    kind === "group"
      ? [{ id: value, title: "", items: found }]
      : [
          // A genre's own playlist first (on a genre's page), then the sections.
          { id: "genres", title: msg("Genres"), items: found.filter((a) => !GROUPS.some((g) => g.test(a))) },
          ...GROUPS.map((g) => ({ id: g.id, title: g.title, items: found.filter(g.test) })),
        ],
  );
</script>

<div class="page" use:keepScroll>
  {#if title === null}
    <p class="empty">{t("Diese Seite gibt es nicht.")} <a href={href("/discover")}>{t("Zu Entdecken")}</a></p>
  {:else}
    <div class="toolbar">
      <div>
        <h1 use:pageTitle={title}>{title}</h1>
        {#if lists}<p class="count">{tn(found.length, "{n} Playlist", "{n} Playlists")}</p>{/if}
      </div>
    </div>
    {#if lists === null}
      <p class="empty">{failed ? t("Diese Seite konnte nicht geladen werden.") : t("Lädt …")}</p>
    {:else if !found.length}
      <p class="empty">{t("Hier gibt es gerade keine Playlists.")} <a href={href("/discover")}>{t("Zu Entdecken")}</a></p>
    {:else}
      {#each sections as s (s.id)}
        {#if s.items.length}
          <section>
            {#if s.title && sections.filter((x) => x.items.length).length > 1}<h2>{t(s.title)}</h2>{/if}
            <div class="grid">
              {#each s.items as a (a.id)}<AutoCard playlist={a} />{/each}
            </div>
          </section>
        {/if}
      {/each}
    {/if}
  {/if}
</div>

<style>
  .page {
    padding-bottom: 32px;
  }
  h2 {
    font-size: 1.05rem;
    margin: 24px 24px 12px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 20px;
    padding: 0 24px;
  }
  @media (max-width: 560px) {
    h2 {
      margin: 20px 16px 10px;
    }
    .grid {
      grid-template-columns: repeat(2, 1fr);
      gap: 14px;
      padding: 0 16px;
    }
  }
</style>
