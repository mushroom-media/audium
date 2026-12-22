<script lang="ts">
  // The year's Rewind among the seasonal playlists on Discover (lib/rewindFeature.ts).
  import type { Playlist } from "../api";
  import { byLine, subLine } from "../owner";
  import { peek } from "../peek";
  import { playPlaylist } from "../playPlaylist";
  import { href } from "../router.svelte";
  import CardPlay from "./CardPlay.svelte";
  import PlaylistCover from "./PlaylistCover.svelte";

  let { playlist }: { playlist: Playlist } = $props();
  let pointed = $state(false);
</script>

<a class="card" href={href(`/playlists/${playlist.id}`)} use:peek={(on) => (pointed = on)}>
  <div class="art">
    <PlaylistCover {playlist} size={256} />
    {#if pointed}<CardPlay ref="playlist:{playlist.id}" name={playlist.name} start={() => playPlaylist(playlist)} />{/if}
  </div>
  <div class="title">{playlist.name}</div>
  <div class="sub">{subLine(byLine(playlist), playlist.item_count)}</div>
</a>

<style>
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
</style>
