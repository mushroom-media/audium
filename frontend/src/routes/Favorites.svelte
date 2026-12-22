<script lang="ts">
  import { get, type Page, type Track } from "../lib/api";
  import Icon from "../lib/components/Icon.svelte";
  import HeaderActions from "../lib/components/HeaderActions.svelte";
  import { openMenu } from "../lib/ui.svelte";
  import TrackRow from "../lib/components/TrackRow.svelte";
  import TrackListHead from "../lib/components/TrackListHead.svelte";
  import VirtualList from "../lib/components/VirtualList.svelte";
  import { plural } from "../lib/format";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { mine } from "../lib/mine.svelte";
  import { keptList } from "../lib/paged.svelte";
  import { player } from "../lib/player.svelte";
  import { t } from "../lib/i18n.svelte";

  const QUEUE_WINDOW = 500;
  // Reload when the set of favorites changes (hearts clicked elsewhere).
  const list = $derived.by(() => {
    void mine.favoriteTracks.size;
    return keptList<Track>("favorites", (offset, limit, signal) => get<Page<Track>>("/favorites/track", { offset, limit }, signal));
  });

  // What the "…" menu queues: the same window as playing (the list is paged, the menu needs the tracks).
  let menuTracks = $state<Track[]>([]);
  $effect(() => {
    if (!list.total) {
      menuTracks = [];
      return;
    }
    let current = true;
    list.slice(0, QUEUE_WINDOW).then((tracks) => current && (menuTracks = tracks));
    return () => (current = false);
  });

  /** `index` null: the whole list, no particular track first. */
  async function playFrom(index: number | null, shuffle: boolean | null = null) {
    const tracks = await list.slice(index ?? 0, QUEUE_WINDOW);
    player.playTracks(tracks, index === null ? null : 0, shuffle, { kind: "Playlist", name: "Lieblingssongs", path: "/favorites", ref: "favorites" });
  }
</script>

<VirtualList count={list.total ?? 0} rowHeight={56} onrange={(s, e) => list.ensure(s, e)} label={t("Lieblingssongs")} keep="favorites">
  {#snippet header()}
    <header class="hero">
      <div class="badge" aria-hidden="true"><Icon name="heart" size={56} filled /></div>
      <div>
        <p class="kind">{t("Playlist")}</p>
        <h1 use:pageTitle={"Lieblingssongs"}>{t("Lieblingssongs")}</h1>
        {#if list.total !== null}<p class="count">{plural(list.total, "Titel", "Titel")}</p>{/if}
        <div class="actions">
          <HeaderActions
            ref="favorites"
            title={t("Lieblingssongs")}
            disabled={!list.total}
            play={() => playFrom(null)}
            shuffle={() => playFrom(null, true)}
            menuDisabled={!menuTracks.length}
            openMenu={(e) => openMenu(e, { kind: "tracks", tracks: menuTracks }, t("Lieblingssongs"))}
          />
        </div>
      </div>
    </header>
    {#if list.total === 0}<p class="empty">{t("Markiere Titel mit dem Herz, dann erscheinen sie hier.")}</p>{/if}
  {/snippet}
  {#snippet columns()}
    {#if list.total}<TrackListHead inset="0 16px" />{/if}
  {/snippet}
  {#snippet row(i)}
    <div class="pad"><TrackRow track={list.get(i)} source="favorites" number={i + 1} onplay={() => playFrom(i)} /></div>
  {/snippet}
</VirtualList>

<style>
  .hero {
    display: flex;
    gap: 28px;
    align-items: flex-end;
    padding: 32px 24px 20px;
  }
  .badge {
    width: min(180px, 30vw);
    aspect-ratio: 1;
    border-radius: var(--radius-sm);
    display: grid;
    place-items: center;
    color: var(--accent-contrast);
    background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 40%, #6b3fa0));
    flex: none;
  }
  .kind {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  h1 {
    font-size: clamp(1.6rem, 4vw, 2.8rem);
    margin: 6px 0 4px;
    letter-spacing: -0.02em;
  }
  .actions {
    display: flex;
    gap: 10px;
    margin-top: 14px;
  }
  .pad {
    height: 100%;
    padding: 0 16px;
  }
  @media (max-width: 560px) {
    .hero {
      flex-direction: column;
      align-items: flex-start;
      padding: 20px 16px 12px;
    }
    .badge {
      width: 120px;
    }
  }
</style>
