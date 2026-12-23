<script lang="ts">
  // The overview page of Entdecken, the same for every tile and section: all playlists of a
  // section ("/discover/group/charts"), a country ("/discover/country/de"), a decade
  // ("/discover/decade/1980") or a genre ("/discover/genre/rock": the broad genre, its genres such
  // as Brit-Rock, and their decades). By section, each a grid, on a phone a row that scrolls
  // sideways. Which playlists belong where comes from their keys (lib/discoverGroups.ts), which
  // genres belong to a broad one from /discover/genres; there is no endpoint of its own.
  import { coverUrl, flagUrl, get, type AutoPlaylist, type GenreOverview } from "../lib/api";
  import AutoCard from "../lib/components/AutoCard.svelte";
  import CardGrid from "../lib/components/CardGrid.svelte";
  import Section from "../lib/components/Section.svelte";
  import DiscoverSkeleton from "../lib/components/DiscoverSkeleton.svelte";
  import GenreTile from "../lib/components/GenreTile.svelte";
  import CategoryTile from "../lib/components/CategoryTile.svelte";
  import { SECTIONS, facetLists, facetTitle, facets, suggested } from "../lib/discoverGroups";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { href, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { locale, t, tn } from "../lib/i18n.svelte";
  import { session } from "../lib/session.svelte";

  let { kind, value }: { kind: string; value: string } = $props();
  // The same list as Entdecken: coming from there, the page is there at once.
  let lists = $state<AutoPlaylist[] | null>(recallEntry("discover:lists") ?? null);
  let failed = $state(false);
  // The broad genres with their genres, for a genre's page (the same as Entdecken's tiles).
  let genres = $state<GenreOverview | null>(recallEntry("discover:genres") ?? null);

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
    if (kind === "genre")
      get<GenreOverview>("/discover/genres", undefined, ctrl.signal).then(
        (g) => {
          genres = g;
          rememberEntry("discover:genres", g);
        },
        () => {},
      );
    return () => ctrl.abort();
  });

  // Like Entdecken: lists out of their season are not suggested here either (search finds them).
  const offered = $derived(lists ? suggested(lists) : null);
  const families = $derived(genres?.families ?? []);
  const title = $derived(facetTitle(kind, value, offered ?? [], locale(), families));
  const found = $derived(offered ? facetLists(kind, value, offered, families) : []);
  // A country without the playlist of its artists: the admin is told how it comes to be (it needs the
  // artists' countries, switched on under Schnittstellen, or set by hand).
  const noArtists = $derived(kind === "country" && session.user?.role === "admin" && lists !== null && !found.some((a) => a.key.startsWith("country:")));
  // "/discover/all/country" and ".../decade": every country or decade as a tile, as on Entdecken.
  const all = $derived(kind === "all" && offered && (value === "country" || value === "decade") ? facets(offered, locale())[value] : null);
  // By section (a decade: its charts, the decade, its genres); a section's page is one.
  const sections = $derived(
    kind === "group" ? [{ id: value, title: "", items: found }] : SECTIONS.map((g) => ({ id: g.id, title: g.title, items: found.filter(g.test) })),
  );
</script>

<div class="page" use:keepScroll>
  {#if title === null}
    <p class="empty">{t("Diese Seite gibt es nicht.")} <a href={href("/discover")}>{t("Zu Entdecken")}</a></p>
  {:else}
    <div class="toolbar">
      <div>
        <h1 use:pageTitle={title}>{title}</h1>
        {#if lists}<p class="count">{all ? tn(all.length, "{n} Eintrag", "{n} Einträge") : tn(found.length, "{n} Playlist", "{n} Playlists")}</p>{/if}
      </div>
    </div>
    {#if lists === null && !failed}
      <DiscoverSkeleton />
    {:else if lists === null}
      <p class="empty">{t("Diese Seite konnte nicht geladen werden.")}</p>
    {:else if all?.length}
      <Section>
        <CardGrid min={200} gap={14} phoneGap={10}>
          {#each all as f (f.value)}
            <CategoryTile
              href={href(`/discover/${value}/${f.value}`)}
              label={f.label}
              sub={tn(f.count, "{n} Playlist", "{n} Playlists")}
              image={value === "country" ? flagUrl(f.value) : coverUrl(f.cover, 256)}
            />
          {/each}
        </CardGrid>
      </Section>
    {:else if !found.length}
      <p class="empty">{t("Hier gibt es gerade keine Playlists.")} <a href={href("/discover")}>{t("Zu Entdecken")}</a></p>
    {:else}
      {#each sections as s (s.id)}
        {#if s.items.length}
          <Section title={s.title && sections.filter((x) => x.items.length).length > 1 ? t(s.title) : ""}>
            <CardGrid start wide sideways="phone">
              {#each s.items as a (a.id)}
                <!-- A broad genre as a whole, as under "Alle Genres": apart from its genre of the same name. -->
                {#if a.key.startsWith("family:")}<GenreTile playlist={a} label={t("Alles aus {name}", { name: a.name })} />{:else}<AutoCard playlist={a} />{/if}
              {/each}
            </CardGrid>
          </Section>
        {/if}
      {/each}
      {#if noArtists}
        <p class="empty">
          {t(
            "Noch keine Playlist mit Künstlern aus diesem Land. Sie entsteht ab 20 Titeln. Die Herkunftsländer kommen von MusicBrainz oder ListenBrainz (Einstellungen > Schnittstellen) oder von Hand auf der Künstlerseite.",
          )}
          <a href={href("/settings/interfaces")}>{t("Zu den Schnittstellen")}</a>
        </p>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .page {
    padding-bottom: 32px;
  }
</style>
