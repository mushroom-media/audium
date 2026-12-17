<script lang="ts">
  import { byAudium, subLine } from "../owner";
  // An auto-playlist as a cover card (Discover, "Alle Genres", the admin page). `actions`: extra
  // buttons below, e.g. publish or restore for the admin.
  import type { Snippet } from "svelte";
  import type { AutoPlaylist } from "../api";
  import { ORIGINS } from "../origin";
  import { href } from "../router.svelte";
  import Cover from "./Cover.svelte";
  import Icon from "./Icon.svelte";
  import CardPlay from "./CardPlay.svelte";
  import { peek } from "../peek";
  import { playAuto } from "../playPlaylist";
  import { t } from "../i18n.svelte";

  let { playlist, actions }: { playlist: AutoPlaylist; actions?: Snippet } = $props();
  const origin = $derived(ORIGINS[playlist.origin]);
  let pointed = $state(false);
</script>

<a class="card" href={href(`/discover/${playlist.id}`)} use:peek={(on) => (pointed = on)}>
  <div class="art">
    <Cover hash={playlist.cover} size={256} />
    {#if pointed && playlist.track_count}
      <span class="dim" aria-hidden="true"></span>
      <CardPlay ref="auto:{playlist.id}" name={playlist.name} start={() => playAuto(playlist.id, playlist.name)} />
    {/if}
    <span class="badge" role="img" title={t(origin.label)} aria-label={t(origin.label)}><Icon name={origin.icon} size={14} /></span>
  </div>
  <div class="title">{playlist.name}</div>
  <!-- Where the tracks come from: the badge on the cover says it. -->
  <div class="sub">{subLine(byAudium(), playlist.track_count)}</div>
  {#if actions}{@render actions()}{/if}
</a>

<style>
  .card {
    color: inherit;
    text-decoration: none;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .art {
    position: relative;
    margin-bottom: 8px;
  }
  .dim {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-sm);
    background: rgb(0 0 0 / 0.35);
    pointer-events: none;
  }
  @media (hover: none) {
    .dim {
      display: none;
    }
  }
  .badge {
    position: absolute;
    top: 8px;
    left: 8px;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.55);
    color: var(--accent);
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
</style>
