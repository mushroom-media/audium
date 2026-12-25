<script lang="ts">
  import { get, type Album, type AlbumDetail } from "../api";
  import { player } from "../player.svelte";
  import { href } from "../router.svelte";
  import { openMenu } from "../ui.svelte";
  import { longPressMenu } from "../longPress";
  import CardPlay from "./CardPlay.svelte";
  import Cover from "./Cover.svelte";
  import Icon from "./Icon.svelte";
  import { downloads } from "../downloadState.svelte";
  import { t } from "../i18n.svelte";
  import { partLabel } from "../offlineAlbums";
  import { albumSource, isBook } from "../audiobook";

  /** `showYear`: the year sits right-aligned next to the artist (lists sorted by year). */
  let { album, showYear = false }: { album: Album | undefined; showYear?: boolean } = $props();
  // Offline, found with a search or filter: only some of its tracks are downloaded.
  const part = $derived(album ? partLabel(album) : null);
  const book = $derived(isBook(album));

  async function play() {
    if (!album) return;
    const detail = await get<AlbumDetail>(`/albums/${album.id}`);
    player.playTracks(detail.tracks, 0, false, albumSource(detail));
  }
</script>

{#if album}
  <a
    class="card"
    use:longPressMenu
    href={href(`/albums/${album.id}`)}
    title={album.title}
    oncontextmenu={(e) => album && openMenu(e, { kind: "album", album }, album.title)}
  >
    <div class="art" class:book>
      <Cover hash={album.cover} alt="" portrait={book} />
      <CardPlay ref="album:{album.id}" name={album.title} start={play} />
      {#if book}<span class="badge" aria-hidden="true">{t("Hörbuch")}</span>{/if}
    </div>
    <!-- Downloaded for offline (the app): a mark before the title, inline so no stylesheet grows. -->
    <div class="title">
      {#if import.meta.env.VITE_AUDIUM_APP === "1" && downloads.sets[`album:${album.id}`]}<span
          title={t("Heruntergeladen")}
          aria-label={t("Heruntergeladen")}
          role="img"
          style="margin-right: 4px; vertical-align: -2px"
        >
          <Icon name="download" size={14} />
        </span>{/if}{album.title}
    </div>
    <div class="sub">
      <span class="artist">{book ? `${t("Hörbuch")} · ${album.artist}` : album.artist}</span>
      {#if showYear && album.year}<span class="year">{album.year}</span>{/if}
      {#if part}<span class="part">{part}</span>{/if}
    </div>
  </a>
{:else}
  <div class="card skeleton" aria-hidden="true">
    <div class="art"><div class="ph"></div></div>
    <div class="title bar"></div>
    <div class="sub bar short"></div>
  </div>
{/if}

<style>
  .card {
    display: block;
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }
  .art {
    position: relative;
  }
  .art.book {
    display: flex;
    aspect-ratio: 1;
  }
  .badge {
    position: absolute;
    top: 6px;
    left: 6px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--surface-1);
    color: var(--text);
    font-size: 0.72rem;
    font-weight: 600;
    box-shadow: 0 0 0 1px var(--line);
  }
  .ph {
    aspect-ratio: 1;
    border-radius: var(--radius-sm);
    background: var(--surface-2);
  }
  .title {
    margin-top: 10px;
    font-weight: 550;
    font-size: 0.92rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    display: flex;
    gap: 8px;
    color: var(--text-muted);
    font-size: 0.85rem;
    min-height: 1.2em;
  }
  .artist {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .year,
  .part {
    flex: none;
    font-variant-numeric: tabular-nums;
  }
  .bar {
    height: 0.8em;
    border-radius: 4px;
    background: var(--surface-2);
    width: 80%;
  }
  .bar.short {
    width: 50%;
    margin-top: 6px;
  }
</style>
