<script lang="ts">
  // The Mix der Woche on Discover. It joins the playlist list only once it is hearted: the heart
  // sits on its cover, next to (not inside) the link.
  import type { Playlist } from "../api";
  import { t } from "../i18n.svelte";
  import { toggleMixSaved } from "../mine.svelte";
  import { byLine, subLine } from "../owner";
  import { peek } from "../peek";
  import { playPlaylist } from "../playPlaylist";
  import { href } from "../router.svelte";
  import CardPlay from "./CardPlay.svelte";
  import Icon from "./Icon.svelte";
  import PlaylistCover from "./PlaylistCover.svelte";

  let { playlist }: { playlist: Playlist } = $props();
  let pointed = $state(false);
</script>

<div class="wrap">
  <a class="card" href={href(`/playlists/${playlist.id}`)} use:peek={(on) => (pointed = on)}>
    <div class="art">
      <PlaylistCover {playlist} size={256} />
      {#if pointed}<CardPlay ref="playlist:{playlist.id}" name={playlist.name} start={() => playPlaylist(playlist)} />{/if}
    </div>
    <div class="title">{playlist.name}</div>
    <div class="sub">{subLine(byLine(playlist), playlist.item_count)}</div>
  </a>
  <button
    type="button"
    class="heart"
    class:on={playlist.saved}
    aria-pressed={!!playlist.saved}
    aria-label={playlist.saved ? t("Aus den Playlists entfernen") : t("Zu den Playlists hinzufügen")}
    title={playlist.saved ? t("Aus den Playlists entfernen") : t("Zu den Playlists hinzufügen")}
    onclick={() => toggleMixSaved(playlist)}
  >
    <Icon name="heart" size={18} filled={!!playlist.saved} />
  </button>
</div>

<style>
  .wrap {
    position: relative;
    min-width: 0;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    color: inherit;
    text-decoration: none;
  }
  .art {
    position: relative;
    margin-bottom: 8px;
  }
  .title {
    font-weight: 550;
  }
  .title,
  .sub {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .heart {
    position: absolute;
    top: 8px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
    color: #fff;
    background: rgb(0 0 0 / 0.55);
  }
  .heart.on {
    color: var(--accent);
  }
</style>
