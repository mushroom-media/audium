<script lang="ts">
  import { can } from "../lib/source.svelte";
  import { byLine, subLine } from "../lib/owner";
  import { get, type Album, type Page, type RecentItem } from "../lib/api";
  import CardGrid from "../lib/components/CardGrid.svelte";
  import Section from "../lib/components/Section.svelte";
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
  import { kindQuery, type ContinueItem } from "../lib/audiobook";
  import { homeBooks, type BookInfo } from "../lib/homeBooks";
  import ContinueCard from "../lib/components/ContinueCard.svelte";
  import KindChips from "../lib/components/KindChips.svelte";

  let recent = $state<Album[] | null>(recallEntry("home:recent") ?? null);
  // null while loading.
  let played = $state<RecentItem[] | null>(recallEntry("home:played") ?? null);
  // Stations that fit what was played lately (artists, an album, favourite tracks)
  let radios = $state<RecentItem[] | null>(recallEntry("home:radios") ?? null);

  let waited = $state(false);
  // The books: how many there are and which were started; null while loading (see homeBooks.ts).
  let bookInfo = $state<BookInfo | null>(null);
  const books = $derived(homeBooks(can("discover") && session.settings.audiobooks === "on", session.settings.home_kind, bookInfo, waited));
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
    if (can("discover") && session.settings.audiobooks === "on") void loadBooks(ctrl.signal);
    get<RecentItem[]>("/history/recent", { limit: 6 }, ctrl.signal)
      .then((r) => {
        played = r;
        rememberEntry("home:played", r);
      })
      .catch(() => (played ??= []));
    return () => ctrl.abort();
  });

  async function loadBooks(signal: AbortSignal) {
    const [total, started] = await Promise.all([
      get<Page<Album>>("/albums", { kind: "audiobook", limit: 1 }, signal).then((p) => p.total ?? p.items.length),
      get<ContinueItem[]>("/audiobooks/continue", undefined, signal),
    ]).catch(() => [0, []] as [number, ContinueItem[]]);
    bookInfo = { total, started };
  }

  // The newest albums, of what the chips choose.
  // Only once the books are known, and again only when the choice changes (not for each answer).
  const booksReady = $derived(books.ready);
  const wantKind = $derived(books.kind);
  $effect(() => {
    if (!booksReady) return;
    const kind = wantKind;
    const ctrl = new AbortController();
    get<Page<Album>>("/albums", { sort: "added", limit: 12, ...kindQuery(kind) }, ctrl.signal)
      .then((p) => {
        recent = p.items;
        if (kind === "all") rememberEntry("home:recent", p.items);
      })
      .catch(() => {});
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

  {#if books.ready}
    {#if books.chips}<KindChips />{/if}

    {#if books.started}
      <Section title={t("Weiterhören")} all={{ href: href("/audiobooks"), label: t("Alle Hörbücher") }} dense plain>
        <CardGrid min={168} room>
          {#each bookInfo?.started ?? [] as item (item.album.id)}<ContinueCard {item} />{/each}
        </CardGrid>
      </Section>
    {/if}

    {#if hasRewind}{@const RewindFeature = rewindBlock.component}{#if RewindFeature}<RewindFeature playlists={mine.playlists} />{/if}{/if}

    {#if show.played && books.music}
      <Section title={t("Zuletzt gehört")} dense>
        <CardGrid min={168} phoneGap={8} room busy={!played}>
          <!-- The top of the page: its covers load at once (largest image, LCP), not lazily. -->
          <EagerCovers>
            {#if played}
              {#each played as item (`${item.type}:${item.radio_of}:${item.id}`)}<RecentCard {item} compact />{/each}
            {:else}
              {#each placeholders(6) as i (i)}<CardSkeleton compact />{/each}
            {/if}
          </EagerCovers>
        </CardGrid>
      </Section>
    {/if}

    {#if show.radios && books.music}
      <Section title={t("Radios für dich")} dense>
        <CardGrid min={168} room busy={!radios}>
          {#if radios}
            <!-- Without the reason the server sends along ("Oft gehört"): the cards show only the name. -->
            {#each radios as item (`${item.radio_of}:${item.id}`)}<RecentCard item={{ ...item, subtitle: null }} />{/each}
          {:else}
            {#each placeholders(6) as i (i)}<CardSkeleton />{/each}
          {/if}
        </CardGrid>
      </Section>
    {/if}

    {#if show.lists && can("playlists") && books.music}
      <Section title={t("Playlists")} all={{ href: href("/playlists"), label: t("Alle anzeigen") }} dense plain>
        {#snippet actions()}
          {#if !isDemo()}<button class="btn small" onclick={newPlaylist}><Icon name="plus" size={16} /> {t("Neu")}</button>{/if}
        {/snippet}
        <CardGrid min={240} gap={10} phoneGap={8} room>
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
        </CardGrid>
      </Section>
    {/if}

    {#if show.recent}
      <Section
        title={books.kind === "audiobook" ? t("Neue Hörbücher") : t("Neu hinzugefügt")}
        all={books.kind === "audiobook"
          ? { href: href("/audiobooks"), label: t("Alle Hörbücher") }
          : { href: href("/library?tab=albums&sort=added"), label: t("Alle Alben") }}
        dense
        plain
      >
        {#if recent && recent.length === 0}
          <p class="empty">
            {session.user?.role === "admin"
              ? t("Deine Bibliothek ist noch leer. Der erste Scan läuft im Hintergrund – den Fortschritt siehst du in den Einstellungen.")
              : t("Deine Bibliothek ist noch leer. Der erste Scan läuft im Hintergrund.")}
          </p>
        {:else}
          <CardGrid min={168} room>
            {#each recent ?? Array(12).fill(undefined) as album, i (album?.id ?? `p${i}`)}<AlbumCard {album} />{/each}
          </CardGrid>
        {/if}
      </Section>
    {/if}
  {/if}
</div>

<style>
  .small {
    height: 32px;
    padding: 0 12px;
    font-size: 0.85rem;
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
</style>
