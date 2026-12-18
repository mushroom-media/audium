<script lang="ts">
  import { can } from "../lib/source.svelte";
  import { byLine, subLine } from "../lib/owner";
  import { get, type Album, type Page, type RecentItem } from "../lib/api";
  import AlbumCard from "../lib/components/AlbumCard.svelte";
  import PlaylistCover from "../lib/components/PlaylistCover.svelte";
  import CardPlay from "../lib/components/CardPlay.svelte";
  import { rewindBlock } from "../lib/dialogs.svelte";
  import { peek } from "../lib/peek";
  import { playFavorites, playPlaylist } from "../lib/playPlaylist";
  import RecentCard from "../lib/components/RecentCard.svelte";
  import CardSkeleton from "../lib/components/CardSkeleton.svelte";
  import EagerCovers from "../lib/components/EagerCovers.svelte";
  import { homeSections, SECTION_WAIT_MS } from "../lib/homeSections";
  import Icon from "../lib/components/Icon.svelte";
  import { plural } from "../lib/format";
  import { mine, newPlaylistFlow } from "../lib/mine.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { href, navigate, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { openMenu } from "../lib/ui.svelte";
  import { longPressMenu } from "../lib/longPress";
  import { isDemo, session } from "../lib/session.svelte";
  import { msg, t } from "../lib/i18n.svelte";

  let recent = $state<Album[] | null>(recallEntry("home:recent") ?? null);
  // null while loading.
  let played = $state<RecentItem[] | null>(recallEntry("home:played") ?? null);
  // Stations that fit what was played lately (artists, an album, favourite tracks)
  let radios = $state<RecentItem[] | null>(recallEntry("home:radios") ?? null);

  let waited = $state(false);
  // Sections top to bottom, each once the ones above have their data (no layout shift, see there).
  const show = $derived(homeSections({ played, radios, playlistsLoaded: mine.playlistsLoaded, waited }));
  const placeholders = (n: number) => Array.from({ length: n }, (_, i) => i);

  $effect(() => {
    const timer = setTimeout(() => (waited = true), SECTION_WAIT_MS);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const ctrl = new AbortController();
    get<RecentItem[]>("/radio/suggestions", { limit: 6 }, ctrl.signal)
      .then((r) => {
        radios = r;
        rememberEntry("home:radios", r);
      })
      // Failed: no section, and the ones below still show.
      .catch(() => (radios ??= []));
    get<Page<Album>>("/albums", { sort: "added", limit: 12 }, ctrl.signal)
      .then((p) => {
        recent = p.items;
        rememberEntry("home:recent", p.items);
      })
      .catch(() => {});
    get<RecentItem[]>("/history/recent", { limit: 6 }, ctrl.signal)
      .then((r) => {
        played = r;
        rememberEntry("home:played", r);
      })
      .catch(() => (played ??= []));
    return () => ctrl.abort();
  });

  // The year's Rewind gets a block of its own in its first week (longer it is up in Discover); the
  // block decides that itself, so the start page only looks for a Rewind at all.
  const hasRewind = $derived(mine.playlists.some((p) => p.kind === "rewind"));
  /** The playlist under the pointer or with the focus: only it has the play button (peek.ts). */
  // Each on its own: the focus can be on one and the pointer on another.
  let pointed = $state<Record<string, boolean>>({});
  const point = (key: number | "favorites", on: boolean) => (pointed[key] = on);

  async function newPlaylist() {
    const pl = await newPlaylistFlow();
    if (pl) navigate(`/playlists/${pl.id}`);
  }

  const greeting = $derived.by(() => {
    const h = new Date().getHours();
    return t(h < 11 ? msg("Guten Morgen") : h < 18 ? msg("Hallo") : msg("Guten Abend"));
  });
</script>

<div class="page" use:keepScroll>
  <!-- No name without an account (the device's own music): "Good evening", not "Good evening, This device". -->
  <div class="toolbar"><h1>{greeting}{session.user?.id ? `, ${session.user.display_name}` : ""}</h1></div>

  {#if hasRewind}{@const RewindFeature = rewindBlock.component}{#if RewindFeature}<RewindFeature playlists={mine.playlists} />{/if}{/if}

  {#if show.played}
    <div class="section-head"><h2>{t("Zuletzt gehört")}</h2></div>
    <div class="grid played" aria-busy={!played}>
      <!-- The top of the page: its covers load at once (largest image, LCP), not lazily. -->
      <EagerCovers>
        {#if played}
          {#each played as item (`${item.type}:${item.radio_of}:${item.id}`)}<RecentCard {item} compact />{/each}
        {:else}
          {#each placeholders(6) as i (i)}<CardSkeleton compact />{/each}
        {/if}
      </EagerCovers>
    </div>
  {/if}

  {#if show.radios}
    <div class="section-head"><h2>{t("Radios für dich")}</h2></div>
    <div class="grid" aria-busy={!radios}>
      {#if radios}
        <!-- Without the reason the server sends along ("Oft gehört"): the cards show only the name. -->
        {#each radios as item (`${item.radio_of}:${item.id}`)}<RecentCard item={{ ...item, subtitle: null }} />{/each}
      {:else}
        {#each placeholders(6) as i (i)}<CardSkeleton />{/each}
      {/if}
    </div>
  {/if}

  {#if show.lists && can("playlists")}
    <div class="section-head">
      <h2>{t("Playlists")}</h2>
      <span class="head-actions">
        <a href={href("/playlists")}>{t("Alle anzeigen")}</a>
        {#if !isDemo()}<button class="btn small" onclick={newPlaylist}><Icon name="plus" size={16} /> {t("Neu")}</button>{/if}
      </span>
    </div>
    <div class="lists">
      <a class="list" href={href("/favorites")} use:peek={(on) => point("favorites", on)}>
        <span class="art fav" style="position:relative">
          <Icon name="heart" size={22} filled />
          {#if pointed.favorites}<CardPlay cover ref="favorites" name={t("Lieblingssongs")} start={playFavorites} />{/if}
        </span>
        <span class="meta"><strong>{t("Lieblingssongs")}</strong><small>{plural(mine.favoriteTracks.size, "Titel", "Titel")}</small></span>
      </a>
      {#each mine.playlists.slice(0, 11) as p (p.id)}
        <a
          class="list"
          href={href(`/playlists/${p.id}`)}
          use:longPressMenu
          oncontextmenu={(e) => openMenu(e, { kind: "playlist", playlist: p }, p.name)}
          use:peek={(on) => point(p.id, on)}
        >
          <span class="art" style="position:relative">
            <PlaylistCover playlist={p} size={64} />
            {#if pointed[p.id]}<CardPlay cover ref="playlist:{p.id}" name={p.name} start={() => playPlaylist(p)} />{/if}
          </span>
          <span class="meta">
            <strong>{p.name}</strong>
            <small>{subLine(byLine(p), p.item_count)}</small>
          </span>
        </a>
      {/each}
      {#if !mine.playlistsLoaded && !waited}
        {#each placeholders(3) as i (i)}
          <span class="list skeleton" aria-hidden="true"><span class="art ph"></span><span class="bar"></span></span>
        {/each}
      {/if}
    </div>
  {/if}

  {#if show.recent}
    <div class="section-head">
      <h2>{t("Neu hinzugefügt")}</h2>
      <a href={href("/library?tab=albums&sort=added")}>{t("Alle Alben")}</a>
    </div>
    {#if recent && recent.length === 0}
      <p class="empty">
        {session.user?.role === "admin"
          ? t("Deine Bibliothek ist noch leer. Der erste Scan läuft im Hintergrund – den Fortschritt siehst du in den Einstellungen.")
          : t("Deine Bibliothek ist noch leer. Der erste Scan läuft im Hintergrund.")}
      </p>
    {:else}
      <div class="grid">
        {#each recent ?? Array(12).fill(undefined) as album, i (album?.id ?? `p${i}`)}<AlbumCard {album} />{/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 12px 24px 14px;
  }
  h2 {
    font-size: 1.1rem;
    margin: 0;
  }
  .section-head a {
    color: var(--text-muted);
    font-size: 0.88rem;
    text-decoration: none;
    /* 24 px hit area (WCAG 2.5.8) without moving the line */
    padding-block: 4px;
  }
  .head-actions {
    display: flex;
    gap: 14px;
    align-items: center;
  }
  .small {
    height: 32px;
    padding: 0 12px;
    font-size: 0.85rem;
  }
  .section-head a:hover {
    color: var(--text);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
    gap: 20px;
    padding: 0 24px 24px;
  }
  .lists {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 10px;
    padding: 0 24px 24px;
  }
  .list {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--surface-1);
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }
  @media (hover: hover) {
    .list:hover {
      background: var(--surface-2);
    }
  }
  .art {
    width: 48px;
    flex: none;
  }
  .list.skeleton {
    height: 64px;
  }
  .art.ph {
    height: 48px;
    border-radius: 6px;
    background: var(--surface-2);
  }
  .list .bar {
    height: 0.8em;
    width: 50%;
    border-radius: 4px;
    background: var(--surface-2);
  }
  .art.fav {
    height: 48px;
    border-radius: 6px;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--accent-contrast);
  }
  .meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .meta strong,
  .meta small {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta strong {
    font-weight: 550;
  }
  .meta small {
    color: var(--text-muted);
  }
  @media (max-width: 560px) {
    .grid {
      grid-template-columns: repeat(2, 1fr);
      gap: 14px;
      padding: 0 16px 20px;
    }
    .lists,
    .grid.played {
      grid-template-columns: 1fr 1fr;
      padding: 0 16px 20px;
      gap: 8px;
    }
    .section-head {
      margin: 8px 16px 10px;
    }
  }
</style>
