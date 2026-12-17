<script lang="ts">
  // The new Rewind on the start page: cover, what it is, and play (lib/rewindFeature.ts).
  import type { Playlist } from "../api";
  import { plural } from "../format";
  import { playPlaylist } from "../playPlaylist";
  import { href } from "../router.svelte";
  import { t } from "../i18n.svelte";
  import PlaylistCover from "./PlaylistCover.svelte";
  import PlayToggle from "./PlayToggle.svelte";
  import { featuredRewind, isNewRewind } from "../rewindFeature";

  let { playlists }: { playlists: Playlist[] } = $props();
  // Only in the first week; longer it is up in Discover.
  const found = $derived(featuredRewind(playlists));
  const playlist = $derived(found && isNewRewind(found) ? found : null);
</script>

{#if playlist}
  <section class="feature" aria-label={t("Dein Rückblick")}>
    <a href={href(`/playlists/${playlist.id}`)}>
      <span class="art"><PlaylistCover {playlist} size={256} /></span>
      <span class="text">
        <span class="kicker">{t("Dein Rückblick")}</span>
        <span class="name">{playlist.name}</span>
        <span class="sub">{t("Deine meistgehörten Titel des Jahres")} · {plural(playlist.item_count, "Titel", "Titel")}</span>
      </span>
    </a>
    <PlayToggle ref="playlist:{playlist.id}" start={() => playPlaylist(playlist)} />
  </section>
{/if}

<style>
  .feature {
    display: flex;
    align-items: center;
    gap: 16px;
    margin: 0 24px 24px;
    padding: 16px;
    border-radius: 16px;
    background: linear-gradient(120deg, color-mix(in srgb, var(--accent) 22%, var(--surface-1)), var(--surface-1));
  }
  a {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 16px;
    color: inherit;
    text-decoration: none;
  }
  .art {
    width: clamp(72px, 14vw, 136px);
    flex: none;
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kicker {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .name {
    font-size: clamp(1.3rem, 3vw, 2rem);
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .sub {
    font-size: 0.9rem;
  }
</style>
