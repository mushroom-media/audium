<script lang="ts">
  // "Noch nie gehört": every week (from Monday morning) 30 tracks of your library you never
  // played, around one theme. The server picks them (services/never_heard.py); nothing is saved.
  import { untrack } from "svelte";
  import { get, type NeverHeard } from "../lib/api";
  import Cover from "../lib/components/Cover.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import HeaderActions from "../lib/components/HeaderActions.svelte";
  import { openMenu } from "../lib/ui.svelte";
  import TrackRow from "../lib/components/TrackRow.svelte";
  import TrackListHead from "../lib/components/TrackListHead.svelte";
  import { longDuration, plural } from "../lib/format";
  import { pageTitle } from "../lib/headerTitle.svelte";
  import { keepScroll } from "../lib/keepScroll";
  import { player } from "../lib/player.svelte";
  import { recallEntry, rememberEntry } from "../lib/router.svelte";
  import { t } from "../lib/i18n.svelte";

  const REF = "never-heard";
  let list = $state<NeverHeard | null>(untrack(() => recallEntry<NeverHeard>("never-heard")) ?? null);
  let failed = $state(false);

  $effect(() => {
    const ctrl = new AbortController();
    get<NeverHeard>("/discover/never-heard", undefined, ctrl.signal).then(
      (l) => {
        list = l;
        failed = false;
        rememberEntry("never-heard", l);
      },
      (e) => {
        if (e.name !== "AbortError") failed = true;
      },
    );
    return () => ctrl.abort();
  });

  const total = $derived(list?.tracks.reduce((sum, tr) => sum + tr.duration_ms, 0) ?? 0);

  function play(index: number | null = null, shuffle: boolean | null = null) {
    if (list?.tracks.length) player.playTracks(list.tracks, index, shuffle, { kind: "Playlist", name: list.name, path: "/discover/never-heard", ref: REF });
  }
</script>

<div class="page" use:keepScroll>
  {#if failed && !list}
    <p class="empty">{t("Diese Seite konnte nicht geladen werden.")}</p>
  {:else if list}
    <header class="hero">
      <div class="art">
        {#if list.cover}<Cover hash={list.cover} size={256} />{:else}<div class="blank"><Icon name="compass" size={64} /></div>{/if}
      </div>
      <div class="info">
        <p class="kind"><Icon name="spark" size={13} /> {t("Jeden Montag neu")}</p>
        <h1 use:pageTitle={list.name}>{list.name}</h1>
        <p class="desc">{list.description}</p>
        {#if list.tracks.length}
          <p class="by">{plural(list.tracks.length, "Titel", "Titel")}, {longDuration(total)}</p>
        {/if}
        <div class="actions">
          <HeaderActions
            ref={REF}
            title={list.name}
            disabled={!list.tracks.length}
            play={() => play()}
            shuffle={() => play(null, true)}
            menuDisabled={!list.tracks.length}
            openMenu={(e) => list && openMenu(e, { kind: "tracks", tracks: list.tracks }, list.name)}
          />
        </div>
      </div>
    </header>
    {#if !list.tracks.length}
      <p class="empty">{t("Gerade gibt es kein Thema mit genug Titeln, die du noch nie gehört hast. Schau nächste Woche wieder rein.")}</p>
    {:else}
      <div class="list">
        <TrackListHead sticky />
        {#each list.tracks as track, i (track.id)}
          <div class="row-h"><TrackRow {track} number={i + 1} onplay={() => play(i)} /></div>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .hero {
    display: flex;
    gap: 28px;
    align-items: flex-end;
    padding: 32px 24px 20px;
  }
  .art {
    width: min(220px, 36vw);
    flex: none;
    box-shadow: 0 18px 44px rgb(0 0 0 / 0.3);
    border-radius: var(--radius-sm);
  }
  .blank {
    aspect-ratio: 1;
    display: grid;
    place-items: center;
    border-radius: var(--radius-sm);
    background: linear-gradient(135deg, var(--surface-2), var(--surface-1));
    color: var(--accent);
  }
  .info {
    min-width: 0;
  }
  .kind {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  h1 {
    font-size: clamp(1.6rem, 4vw, 2.8rem);
    line-height: 1.1;
    margin: 6px 0 8px;
    letter-spacing: -0.02em;
  }
  .desc,
  .by {
    color: var(--text-muted);
    margin: 0 0 10px;
  }
  .actions {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 8px;
  }
  .list {
    padding: 0 16px 32px;
  }
  .row-h {
    height: 56px;
  }
  @media (max-width: 640px) {
    .hero {
      flex-direction: column;
      align-items: flex-start;
      padding: 20px 16px 12px;
    }
    .art {
      width: min(200px, 60vw);
    }
  }
</style>
