<script lang="ts">
  import { byAudium, subLine } from "../owner";
  // An auto-playlist as a cover card (Discover, "Alle Genres", the admin page). `actions`: extra
  // buttons below, e.g. publish or restore for the admin. The card itself is Card.svelte.
  import type { Snippet } from "svelte";
  import type { AutoPlaylist } from "../api";
  import { ORIGINS } from "../origin";
  import { href } from "../router.svelte";
  import Card from "./Card.svelte";
  import Cover from "./Cover.svelte";
  import Icon from "./Icon.svelte";
  import CardPlay from "./CardPlay.svelte";
  import { playAuto } from "../playPlaylist";
  import { t } from "../i18n.svelte";

  let { playlist, actions }: { playlist: AutoPlaylist; actions?: Snippet } = $props();
  const origin = $derived(ORIGINS[playlist.origin]);
  let pointed = $state(false);
</script>

<!-- Where the tracks come from: the badge on the cover says it. -->
<Card
  href={href(`/discover/${playlist.id}`)}
  title={playlist.name}
  sub={subLine(byAudium(), playlist.track_count)}
  onpeek={(on) => (pointed = on)}
  children={actions}
>
  {#snippet art()}
    <Cover hash={playlist.cover} size={256} />
    {#if pointed && playlist.track_count}
      <span class="dim" aria-hidden="true"></span>
      <CardPlay ref="auto:{playlist.id}" name={playlist.name} start={() => playAuto(playlist.id, playlist.name)} />
    {/if}
    <span class="badge" role="img" title={t(origin.label)} aria-label={t(origin.label)}><Icon name={origin.icon} size={14} /></span>
  {/snippet}
</Card>

<style>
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
</style>
