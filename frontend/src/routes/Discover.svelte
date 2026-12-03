<script lang="ts">
  // Entdecken: what to listen to. "Noch nie gehört" (this week's theme), "Wieder reinhören" (only
  // when there is something), "Gerade passend" (lists in their season, e.g. Christmas songs; out
  // of it they are left out here, search finds them all year), the broad genres as tiles (all of
  // them under "Alle Genres"), the
  // ways in by country, decade and genre, then the published auto-playlists by kind: a few of
  // each, the rest on a page of its own (DiscoverBrowse.svelte). The admin manages the
  // suggestions in Einstellungen > Auto-Playlists.
  import { get, type AutoPlaylist, type GenreOverview, type NeverHeard, type Rediscover } from "../lib/api";
  import AutoCard from "../lib/components/AutoCard.svelte";
  import Cover from "../lib/components/Cover.svelte";
  import GenreTile from "../lib/components/GenreTile.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { ago } from "../lib/format";
  import {
    GROUPS,
    SECTION_LIMIT,
    SECTION_LIMIT_PHONE,
    facets,
    inSeason,
    isGenre,
    suggested,
    type FacetKind,
  } from "../lib/discoverGroups";
  import { ORIGINS } from "../lib/origin";
  import { keepScroll } from "../lib/keepScroll";
  import { href, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { session } from "../lib/session.svelte";
  import { locale, msg, t, tn } from "../lib/i18n.svelte";

  const MAX_GENRE_TILES = 10;
  const MAX_GENRE_TILES_PHONE = 6; // three rows of two; the rest under "Alle Genres"
  const isAdmin = $derived(session.user?.role === "admin");

  let neverHeard = $state<NeverHeard | null>(recallEntry("discover:never-heard") ?? null);
  let rediscover = $state<Rediscover[]>(recallEntry("discover:rediscover") ?? []);
  let genres = $state<GenreOverview | null>(recallEntry("discover:genres") ?? null);
  let lists = $state<AutoPlaylist[] | null>(recallEntry("discover:lists") ?? null);

  $effect(() => {
    const ctrl = new AbortController();
    get<NeverHeard>("/discover/never-heard", undefined, ctrl.signal).then(
      (n) => {
        neverHeard = n;
        rememberEntry("discover:never-heard", n);
      },
      () => {},
    );
    get<Rediscover[]>("/discover/rediscover", undefined, ctrl.signal).then(
      (r) => {
        rediscover = r;
        rememberEntry("discover:rediscover", r);
      },
      () => {},
    );
    get<GenreOverview>("/discover/genres", undefined, ctrl.signal).then(
      (g) => {
        genres = g;
        rememberEntry("discover:genres", g);
      },
      (e) => {
        if (e.name !== "AbortError") genres ??= { families: [], others: [] };
      },
    );
    // Admins get every status from this endpoint; the page shows what everybody sees.
    get<AutoPlaylist[]>("/autoplaylists", undefined, ctrl.signal).then(
      (l) => {
        lists = l.filter((a) => (a.status ?? "published") === "published");
        rememberEntry("discover:lists", lists);
      },
      () => {},
    );
    return () => ctrl.abort();
  });

  const offered = $derived(lists ? suggested(lists) : null);
  // In their season up top, and not once more in their section below.
  const now = $derived(offered?.filter(inSeason) ?? []);
  const shown = $derived(offered?.filter((a) => !isGenre(a) && !inSeason(a)) ?? null);
  const ways = $derived(offered ? facets(offered, locale()) : null);
  const WAYS: { kind: FacetKind; title: string }[] = [
    { kind: "country", title: msg("Länder") },
    { kind: "decade", title: msg("Jahrzehnte") },
    { kind: "genre", title: msg("Genres nach Jahrzehnt") },
  ];

  // The app's phone layout (see App.svelte).
  const phoneQuery = typeof matchMedia === "function" ? matchMedia("(max-width: 860px)") : null;
  let phone = $state(phoneQuery?.matches ?? false);
  $effect(() => {
    if (!phoneQuery) return;
    const update = () => (phone = phoneQuery.matches);
    phoneQuery.addEventListener("change", update);
    return () => phoneQuery.removeEventListener("change", update);
  });

  const tiles = $derived(genres?.families.slice(0, phone ? MAX_GENRE_TILES_PHONE : MAX_GENRE_TILES) ?? []);
  const limit = $derived(phone ? SECTION_LIMIT_PHONE : SECTION_LIMIT);
  const allGenres = $derived((genres?.families.length ?? 0) + (genres?.others.length ?? 0));
</script>

<div class="page" use:keepScroll>
  <div class="toolbar">
    <div>
      <h1>{t("Entdecken")}</h1>
      <p class="count">{t("Automatisch zusammengestellt aus deiner Bibliothek – ohne Cloud.")}</p>
    </div>
    {#if isAdmin}
      <a class="btn ghost" href={href("/settings/autoplaylists")}><Icon name="settings" size={18} /> {t("Verwalten")}</a>
    {/if}
  </div>

  {#if neverHeard?.theme}
    <section>
      <div class="section-head"><h2>{t("Diese Woche")}</h2></div>
      <a class="weekly" href={href("/discover/never-heard")}>
        <span class="weekly-art"><Cover hash={neverHeard.cover} size={256} /></span>
        <span class="weekly-text">
          <span class="kicker"><Icon name="spark" size={13} /> {t("Jede Woche neu")}</span>
          <span class="weekly-name">{neverHeard.name}</span>
          <span class="sub">{t("{n} Titel, die du noch nie gehört hast", { n: neverHeard.tracks.length })}</span>
        </span>
      </a>
    </section>
  {/if}

  {#if rediscover.length}
    <section>
      <div class="section-head"><h2>{t("Wieder reinhören")}</h2></div>
      <div class="row" use:keepScroll={"rediscover"}>
        {#each rediscover as r (`${r.type}:${r.id}`)}
          <a class="card" href={href(r.type === "album" ? `/albums/${r.id}` : `/artists/${r.id}`)}>
            <Cover hash={r.cover} size={256} round={r.type === "artist"} />
            <div class="title">{r.name}</div>
            <div class="sub">{r.type === "album" ? r.subtitle : t("Künstler|einzeln")} · {t("zuletzt {when}", { when: ago(r.last_played) })}</div>
          </a>
        {/each}
      </div>
    </section>
  {/if}

  {#if now.length}
    <section>
      <div class="section-head"><h2>{t("Gerade passend")}</h2></div>
      <div class="grid">
        {#each now as a (a.id)}<AutoCard playlist={a} />{/each}
      </div>
    </section>
  {/if}

  {#if tiles.length}
    <section>
      <div class="section-head">
        <h2>{t("Genres")}</h2>
        {#if allGenres > tiles.length || genres?.families.some((f) => f.genres.length > 1)}
          <a href={href("/genres")}>{t("Alle Genres")} <Icon name="chevron" size={14} /></a>
        {/if}
      </div>
      <div class="tiles">
        {#each tiles as f (f.name)}<GenreTile playlist={f.playlist} label={f.name} />{/each}
      </div>
    </section>
  {/if}

  {#if ways && WAYS.some((w) => ways[w.kind].length)}
    <section class="ways" aria-label={t("Stöbern")}>
      {#each WAYS as w (w.kind)}
        {#if ways[w.kind].length}
          <div class="way">
            <h2>{t(w.title)}</h2>
            <ul class="chips">
              {#each ways[w.kind] as f (f.value)}
                <li><a class="chip" href={href(`/discover/${w.kind}/${f.value}`)}>{f.label} <span class="n">{f.count}<span class="sr-only"> {tn(f.count, "Playlist", "Playlists")}</span></span></a></li>
              {/each}
            </ul>
          </div>
        {/if}
      {/each}
    </section>
  {/if}

  {#if lists === null || genres === null}
    <p class="empty">{t("Lädt …")}</p>
  {:else if !tiles.length && !lists.length && !rediscover.length}
    <p class="empty">
      {isAdmin
        ? t("Noch nichts zu entdecken. Genres erscheinen nach dem ersten Scan, Mixe und Stimmungen nach der Audioanalyse – und wenn du sie unter Einstellungen > Auto-Playlists veröffentlichst.")
        : t("Noch nichts zu entdecken. Genres erscheinen nach dem ersten Scan, Mixe und Stimmungen nach der Audioanalyse, sobald der Admin sie veröffentlicht.")}
    </p>
  {:else if shown?.length}
    {#each GROUPS as g (g.id)}
      {@const items = shown.filter(g.test)}
      {#if items.length}
        <section>
          <div class="section-head">
            <h2>{t(g.title)}</h2>
            {#if items.length > limit}
              <a href={href(`/discover/group/${g.id}`)}>{t("Alle anzeigen ({n})", { n: items.length })} <Icon name="chevron" size={14} /></a>
            {/if}
          </div>
          <div class="grid">
            {#each items.slice(0, limit) as a (a.id)}<AutoCard playlist={a} />{/each}
          </div>
        </section>
      {/if}
    {/each}
    <ul class="legend" aria-label={t("Herkunft")}>
      {#each Object.values(ORIGINS) as o (o.label)}<li title={t(o.hint)}><Icon name={o.icon} size={14} /> {t(o.label)}</li>{/each}
    </ul>
  {/if}
</div>

<style>
  .page {
    padding-bottom: 32px;
  }
  .section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 24px 24px 12px;
  }
  h2 {
    font-size: 1.05rem;
    margin: 0;
  }
  .section-head a {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--text-muted);
    font-size: 0.88rem;
    text-decoration: none;
  }
  .section-head a:hover {
    color: var(--text);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 20px;
    padding: 0 24px;
  }
  /* "Wieder reinhören": one row that scrolls sideways, so it stays small. */
  .row {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 160px;
    gap: 20px;
    /* Room below for the scrollbar: in the Linux app (WebKitGTK) it lies over the content. */
    padding: 0 24px 16px;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  /* "Noch nie gehört": one wide card. */
  .weekly {
    display: flex;
    gap: 16px;
    align-items: center;
    margin: 0 24px;
    padding: 12px;
    max-width: 560px;
    border-radius: 12px;
    background: var(--surface-1);
    color: inherit;
    text-decoration: none;
  }
  .weekly:hover {
    background: var(--surface-2);
  }
  .weekly-art {
    width: 96px;
    flex: none;
  }
  .weekly-text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kicker {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .kicker :global(svg) {
    color: var(--accent);
  }
  .weekly-name {
    font-weight: 650;
    font-size: 1.1rem;
  }
  .toolbar .btn {
    text-decoration: none;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 14px;
    padding: 0 24px;
  }
  .card {
    color: inherit;
    text-decoration: none;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .card :global(.cover) {
    margin-bottom: 8px;
  }
  .title {
    font-weight: 550;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    color: var(--text-muted);
    font-size: 0.85rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* The ways in: countries, decades, genres as rows of links. */
  .ways {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin: 28px 24px 0;
  }
  .way h2 {
    font-size: 0.85rem;
    color: var(--text-muted);
    margin: 0 0 8px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 14px;
    border-radius: 16px;
    background: var(--surface-1);
    color: var(--text);
    font-size: 0.9rem;
    text-decoration: none;
  }
  .chip:hover {
    background: var(--surface-2);
  }
  .chip .n {
    color: var(--text-muted);
    font-size: 0.8rem;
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
    .grid {
      grid-template-columns: repeat(2, 1fr);
      gap: 14px;
      padding: 0 16px;
    }
    .tiles {
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
      padding: 0 16px;
    }
    .row {
      grid-auto-columns: 42%;
      gap: 14px;
      padding: 0 16px 6px;
    }
    .section-head {
      margin: 20px 16px 10px;
    }
    .weekly {
      margin: 0 16px;
    }
    .weekly-art {
      width: 72px;
    }
    .ways {
      margin: 24px 16px 0;
    }
    .legend {
      margin: 24px 16px 0;
    }
  }
</style>
