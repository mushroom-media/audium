<script lang="ts">
  // Entdecken: what to listen to. From the top: "Gerade passend" (lists in their season, e.g.
  // Christmas songs; out of it they are left out here, search finds them all year), "Für dich
  // erstellt" (this week's "Noch nie gehört" and, when there is something, "Wieder reinhören"), then
  // the overviews: tiles for the broad genres, the countries and the decades and the published
  // auto-playlists by kind (Charts, Stimmungen, Mixe, …). Each shows at most SECTION_LIMIT entries and
  // links to a page with all of them. Every overview page is DiscoverBrowse.svelte. The admin manages
  // the suggestions in Einstellungen > Auto-Playlists.
  import { coverUrl, flagUrl, get, type AutoPlaylist, type GenreOverview, type NeverHeard, type Rediscover } from "../lib/api";
  import Card from "../lib/components/Card.svelte";
  import CardGrid from "../lib/components/CardGrid.svelte";
  import FeatureCard from "../lib/components/FeatureCard.svelte";
  import Section from "../lib/components/Section.svelte";
  import AutoCard from "../lib/components/AutoCard.svelte";
  import DiscoverSkeleton from "../lib/components/DiscoverSkeleton.svelte";
  import CategoryTile from "../lib/components/CategoryTile.svelte";
  import Cover from "../lib/components/Cover.svelte";
  import GenreTile from "../lib/components/GenreTile.svelte";
  import RewindCard from "../lib/components/RewindCard.svelte";
  import { mine } from "../lib/mine.svelte";
  import { featuredRewind } from "../lib/rewindFeature";
  import WeeklyMixCard from "../lib/components/WeeklyMixCard.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { ago } from "../lib/format";
  import { GROUPS, SECTION_LIMIT, facets, familySlug, fitsHour, inSeason, isGenre, suggested } from "../lib/discoverGroups";
  import { ORIGINS } from "../lib/origin";
  import { keepScroll } from "../lib/keepScroll";
  import { href, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { session } from "../lib/session.svelte";
  import { locale, msg, t, tn } from "../lib/i18n.svelte";

  const isAdmin = $derived(session.user?.role === "admin");

  let neverHeard = $state<NeverHeard | null>(recallEntry("discover:never-heard") ?? null);
  let rediscover = $state<Rediscover[]>(recallEntry("discover:rediscover") ?? []);
  let genres = $state<GenreOverview | null>(recallEntry("discover:genres") ?? null);
  let lists = $state<AutoPlaylist[] | null>(recallEntry("discover:lists") ?? null);
  // The sections are shown together once all four answers are in (or failed): placeholders
  // until then, so the page does not grow section by section. What the page remembers is there at once.
  let answered = $state({
    never: neverHeard !== null,
    rediscover: recallEntry("discover:rediscover") !== undefined,
    genres: genres !== null,
    lists: lists !== null,
  });
  const ready = $derived(answered.never && answered.rediscover && answered.genres && answered.lists);

  $effect(() => {
    const ctrl = new AbortController();
    get<NeverHeard>("/discover/never-heard", undefined, ctrl.signal).then(
      (n) => {
        neverHeard = n;
        rememberEntry("discover:never-heard", n);
        answered.never = true;
      },
      () => (answered.never = true),
    );
    get<Rediscover[]>("/discover/rediscover", undefined, ctrl.signal).then(
      (r) => {
        rediscover = r;
        rememberEntry("discover:rediscover", r);
        answered.rediscover = true;
      },
      () => (answered.rediscover = true),
    );
    get<GenreOverview>("/discover/genres", undefined, ctrl.signal).then(
      (g) => {
        genres = g;
        rememberEntry("discover:genres", g);
        answered.genres = true;
      },
      (e) => {
        if (e.name !== "AbortError") {
          genres ??= { families: [], others: [] };
          answered.genres = true;
        }
      },
    );
    // Admins get every status from this endpoint; the page shows what everybody sees.
    get<AutoPlaylist[]>("/autoplaylists", undefined, ctrl.signal).then(
      (l) => {
        lists = l.filter((a) => (a.status ?? "published") === "published");
        rememberEntry("discover:lists", lists);
        answered.lists = true;
      },
      () => (answered.lists = true),
    );
    return () => ctrl.abort();
  });

  const offered = $derived(lists ? suggested(lists) : null);
  // In their season up top, and not once more in their section below.
  // So are the time-of-day playlists (Morgens, Abends) at their hour; the hour is read once per visit.
  const hour = new Date().getHours();
  const right = (a: AutoPlaylist) => inSeason(a) || fitsHour(a, hour);
  const now = $derived(offered?.filter(right) ?? []);
  // The year's Rewind is in season too, until 15 January.
  const rewind = $derived(featuredRewind(mine.playlists));
  const shown = $derived(offered?.filter((a) => !isGenre(a) && !right(a)) ?? null);
  const ways = $derived(offered ? facets(offered, locale()) : null);
  // Countries with their flag, decades with their own playlist's cover.
  const WAYS = [
    { kind: "country", title: msg("Länder"), image: (value: string) => flagUrl(value) },
    { kind: "decade", title: msg("Jahrzehnte"), image: (_value: string, cover: string | null) => coverUrl(cover, 256) },
  ] as const;

  const limit = SECTION_LIMIT;
  const tiles = $derived(genres?.families.slice(0, limit) ?? []);
  const allGenres = $derived((genres?.families.length ?? 0) + (genres?.others.length ?? 0));
</script>

<div class="page" use:keepScroll>
  <!-- Phones: search and Entdecken are one tab. The field is a link to the search (its page puts the
       keyboard up and the "back" arrow leads here); wide windows have the search in the top bar. -->
  <!-- The name holds the visible text (WCAG 2.5.3); few nodes, the page's DOM size is gated. -->
  <a class="search-entry" href={href("/search")} aria-label="{t('Suche')}: {t('Titel, Künstler, Alben')}">
    <Icon name="search" size={18} />
    {t("Titel, Künstler, Alben")}
  </a>
  <div class="toolbar">
    <div>
      <h1>{t("Entdecken")}</h1>
      <p class="count">{t("Automatisch zusammengestellt aus deiner Bibliothek – ohne Cloud.")}</p>
    </div>
    {#if isAdmin}
      <a class="btn ghost" href={href("/settings/autoplaylists")}><Icon name="settings" size={18} /> {t("Verwalten")}</a>
    {/if}
  </div>

  {#if !ready}
    <DiscoverSkeleton full />
  {:else}
    {#if now.length || rewind || mine.weeklyMix}
      <Section title={t("Gerade passend")}>
        <CardGrid>
          {#if mine.weeklyMix}<WeeklyMixCard playlist={mine.weeklyMix} />{/if}
          {#if rewind}<RewindCard playlist={rewind} />{/if}
          {#each now as a (a.id)}<AutoCard playlist={a} />{/each}
        </CardGrid>
      </Section>
    {/if}

    {#if neverHeard?.theme || rediscover.length}
      <Section title={t("Für dich erstellt")}>
        {#if neverHeard?.theme}
          <FeatureCard
            href={href("/discover/never-heard")}
            name={neverHeard.name}
            kicker={t("Jeden Montag neu")}
            icon="spark"
            sub={t("{n} Titel, die du noch nie gehört hast", { n: neverHeard.tracks.length })}
          >
            {#snippet art()}<Cover hash={neverHeard!.cover} size={256} />{/snippet}
          </FeatureCard>
        {/if}
        {#if rediscover.length}
          <h3 class:spaced={!!neverHeard?.theme}>{t("Wieder reinhören")}</h3>
          <CardGrid sideways min={160} scrollKey="rediscover">
            {#each rediscover.slice(0, limit) as r (`${r.type}:${r.id}`)}
              <Card
                href={href(r.type === "album" ? `/albums/${r.id}` : `/artists/${r.id}`)}
                title={r.name}
                sub={`${r.type === "album" ? r.subtitle : t("Künstler|einzeln")} · ${t("zuletzt {when}", { when: ago(r.last_played) })}`}
              >
                {#snippet art()}<Cover hash={r.cover} size={256} round={r.type === "artist"} />{/snippet}
              </Card>
            {/each}
          </CardGrid>
        {/if}
      </Section>
    {/if}

    {#if tiles.length}
      <Section
        title={t("Genres")}
        all={allGenres > tiles.length || genres?.families.some((f) => f.genres.length > 1) ? { href: href("/genres"), label: t("Alle Genres") } : undefined}
      >
        <CardGrid min={200} gap={14} phoneGap={10}>
          {#each tiles as f (f.name)}<GenreTile playlist={f.playlist} label={f.name} href={href(`/discover/genre/${familySlug(f)}`)} />{/each}
        </CardGrid>
      </Section>
    {/if}

    {#if ways}
      {#each WAYS as w (w.kind)}
        {#if ways[w.kind].length}
          <Section
            title={t(w.title)}
            all={ways[w.kind].length > limit
              ? { href: href(`/discover/all/${w.kind}`), label: t("Alle anzeigen ({n})", { n: ways[w.kind].length }) }
              : undefined}
          >
            <CardGrid min={200} gap={14} phoneGap={10}>
              {#each ways[w.kind].slice(0, limit) as f (f.value)}
                <CategoryTile
                  href={href(`/discover/${w.kind}/${f.value}`)}
                  label={f.label}
                  sub={tn(f.count, "{n} Playlist", "{n} Playlists")}
                  image={w.image(f.value, f.cover)}
                />
              {/each}
            </CardGrid>
          </Section>
        {/if}
      {/each}
    {/if}

    {#if lists === null || genres === null}
      <p class="empty">{t("Lädt …")}</p>
    {:else if !tiles.length && !lists.length && !rediscover.length}
      <p class="empty">
        {isAdmin
          ? t(
              "Noch nichts zu entdecken. Genres erscheinen nach dem ersten Scan, Mixe und Stimmungen nach der Audioanalyse – und wenn du sie unter Einstellungen > Auto-Playlists veröffentlichst.",
            )
          : t(
              "Noch nichts zu entdecken. Genres erscheinen nach dem ersten Scan, Mixe und Stimmungen nach der Audioanalyse, sobald der Admin sie veröffentlicht.",
            )}
      </p>
    {:else if shown?.length}
      {#each GROUPS as g (g.id)}
        {@const items = shown.filter(g.test)}
        {#if items.length}
          <Section
            title={t(g.title)}
            all={items.length > limit ? { href: href(`/discover/group/${g.id}`), label: t("Alle anzeigen ({n})", { n: items.length }) } : undefined}
          >
            <CardGrid>
              {#each items.slice(0, limit) as a (a.id)}<AutoCard playlist={a} />{/each}
            </CardGrid>
          </Section>
        {/if}
      {/each}
      <ul class="legend" aria-label={t("Herkunft")}>
        {#each Object.values(ORIGINS) as o (o.label)}<li><Icon name={o.icon} size={14} /> {t(o.label)}</li>{/each}
      </ul>
    {/if}
  {/if}
</div>

<style>
  .page {
    padding-bottom: 32px;
  }
  .search-entry {
    display: none;
  }
  @media (max-width: 860px) {
    .search-entry {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 48px;
      margin: 4px 16px 0;
      padding: 0 16px;
      border-radius: 24px;
      background: var(--surface-1);
      color: var(--text-muted);
      text-decoration: none;
    }
  }
  h3 {
    margin: 0 24px 10px;
    font-size: 1rem;
  }
  h3.spaced {
    margin-top: 20px;
  }
  @media (max-width: 560px) {
    h3 {
      margin-inline: 16px;
    }
  }
  .toolbar .btn {
    text-decoration: none;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    list-style: none;
    margin: 28px 24px 0;
    padding: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: help;
  }
  .legend :global(svg) {
    color: var(--accent);
  }
  @media (max-width: 560px) {
    .legend {
      margin: 24px 16px 0;
    }
  }
</style>
