<script lang="ts">
  import { can } from "../lib/source.svelte";
  import { untrack } from "svelte";
  import { get, type AlbumDetail } from "../lib/api";
  import Cover from "../lib/components/Cover.svelte";
  import Heart from "../lib/components/Heart.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import PlayToggle from "../lib/components/PlayToggle.svelte";
  import ShuffleToggle from "../lib/components/ShuffleToggle.svelte";
  import TrackRow from "../lib/components/TrackRow.svelte";
  import TrackListHead from "../lib/components/TrackListHead.svelte";
  import { openMenu, ui } from "../lib/ui.svelte";
  import DownloadStatusImpl from "../lib/components/DownloadStatus.svelte";
  // The app's only: the constant leaves it out of the web build.
  const DownloadStatus = import.meta.env.VITE_AUDIUM_APP === "1" ? DownloadStatusImpl : null;
  import { longDuration, plural } from "../lib/format";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { player } from "../lib/player.svelte";
  import { radioPath } from "../lib/radio";
  import { keepScroll } from "../lib/keepScroll";
  import { href, navigate, recallEntry, rememberEntry } from "../lib/router.svelte";
  import { t } from "../lib/i18n.svelte";

  let { id }: { id: string } = $props();
  let album = $state<AlbumDetail | null>(untrack(() => recallEntry<AlbumDetail>(`album:${id}`)) ?? null);
  let error = $state<string | null>(null);

  $effect(() => {
    void ui.coverChanged; // an admin set or removed an album cover: load again, for cover and colour
    const ctrl = new AbortController();
    error = null;
    get<AlbumDetail>(`/albums/${id}`, undefined, ctrl.signal)
      .then((a) => {
        album = a;
        rememberEntry(`album:${id}`, a);
      })
      .catch((e) => e.name !== "AbortError" && (error = e.message));
    return () => ctrl.abort();
  });

  const discCount = $derived(album ? new Set(album.tracks.map((t) => t.disc_no ?? 1)).size : 0);
  const multiDisc = $derived(discCount > 1);
  const discTitles = $derived(new Map((album?.discs ?? []).map((d) => [d.disc_no, d.title])));

  function play(index: number | null = 0, shuffle = false) {
    if (album) player.playTracks(album.tracks, index, shuffle, { kind: "Album", name: album.title, path: `/albums/${album.id}`, ref: `album:${album.id}` });
  }
</script>

<div class="page" use:keepScroll>
  {#if error}
    <p class="empty">{error}</p>
  {:else if album}
    <header class="hero" class:tinted={album.cover_color} style:--tint={album.cover_color}>
      <div class="art"><Cover hash={album.cover} size={600} alt={t("Cover von {album}", { album: album.title })} /></div>
      <div class="info">
        <p class="kind">{album.compilation ? "Compilation" : "Album"}</p>
        <h1 use:pageTitle={album.title}>{album.title}</h1>
        <p class="by">
          <a href={href(`/artists/${album.artist_id}`)}>{album.artist}</a>
          {#if album.year}<span> · {album.year}</span>{/if}
          {#if discCount > 1}<span> · {t("{n} CDs", { n: discCount })}</span>{/if}
          <span> · {plural(album.track_count, "Titel", "Titel")}, {longDuration(album.duration_ms)}</span>
        </p>
        <div class="actions">
          <PlayToggle ref="album:{album.id}" start={() => play(0, false)} />
          <ShuffleToggle ref="album:{album.id}" start={() => play(null, true)} />
          {#if can("radio")}<button class="btn" onclick={() => album && navigate(radioPath("album", album.id))}>
              <Icon name="radio" size={18} />
              {t("Radio")}
            </button>{/if}
          <Heart kind="album" id={album.id} size={22} />
          <button
            class="icon-btn"
            title={t("Mehr")}
            aria-label={t("Mehr zu {title}", { title: album.title })}
            aria-haspopup="menu"
            aria-expanded="false"
            onclick={(e) => album && openMenu(e, { kind: "album", album }, album.title)}
          >
            <Icon name="more" size={20} />
          </button>
          {#if DownloadStatus}<DownloadStatus subject={{ kind: "album", album }} key="album:{album.id}" />{/if}
        </div>
      </div>
    </header>
    <div class="tracks">
      <TrackListHead showCover={false} showAlbum={false} sticky />
      {#each album.tracks as track, i (track.id)}
        {#if multiDisc && (i === 0 || (album.tracks[i - 1].disc_no ?? 1) !== (track.disc_no ?? 1))}
          <h2 class="disc">
            <Icon name="album" size={16} />
            <span>{t("CD {n}", { n: track.disc_no ?? 1 })}</span>
            {#if discTitles.get(track.disc_no ?? 1)}<span class="disc-title">{discTitles.get(track.disc_no ?? 1)}</span>{/if}
          </h2>
        {/if}
        <div class="row-h">
          <TrackRow
            {track}
            source="album:{album.id}"
            index={i}
            number={track.track_no ?? i + 1}
            showCover={false}
            showAlbum={false}
            onplay={() => play(i, false)}
          />
        </div>
      {/each}
    </div>
  {:else}
    <div class="hero skeleton"><div class="art"><div class="ph"></div></div></div>
  {/if}
</div>

<style>
  .hero {
    display: flex;
    gap: 32px;
    align-items: flex-end;
    padding: 32px 24px 24px;
    position: relative;
    isolation: isolate;
  }
  .hero.tinted::before {
    content: "";
    position: absolute;
    inset: 0;
    top: calc(-1 * var(--page-top, 0px)); /* up behind the see-through top bar on phones */
    z-index: -1;
    background: linear-gradient(to bottom, color-mix(in srgb, var(--tint) 22%, transparent), transparent);
    pointer-events: none;
  }
  .art {
    width: min(260px, 40vw);
    flex: none;
    box-shadow: 0 20px 50px rgb(0 0 0 / 0.35);
    border-radius: var(--radius-sm);
  }
  .ph {
    aspect-ratio: 1;
    background: var(--surface-2);
    border-radius: var(--radius-sm);
  }
  .info {
    min-width: 0;
  }
  .kind {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  h1 {
    font-size: clamp(1.6rem, 4vw, 3rem);
    line-height: 1.1;
    margin: 6px 0 10px;
    letter-spacing: -0.02em;
  }
  .by {
    color: var(--text-muted);
    margin: 0 0 20px;
  }
  .by a {
    color: var(--text);
    font-weight: 550;
    text-decoration: none;
  }
  .by a:hover {
    text-decoration: underline;
  }
  .actions {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
  }
  .tracks {
    padding: 0 16px 32px;
  }
  .row-h {
    height: 52px;
  }
  .disc {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--text-muted);
    margin: 22px 12px 6px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--line);
  }
  .disc:first-child {
    margin-top: 8px;
  }
  .disc-title {
    font-weight: 400;
  }
  .disc-title::before {
    content: "·";
    margin-right: 8px;
  }
  @media (max-width: 640px) {
    .hero {
      flex-direction: column;
      align-items: flex-start;
      padding: 20px 16px;
      gap: 18px;
    }
    .art {
      width: min(240px, 70vw);
      align-self: center;
    }
  }
</style>
