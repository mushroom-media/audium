<script lang="ts">
  // The round button on an album or playlist cover. It knows when that list is what plays: then
  // it stays visible and pauses, and after a pause it carries on instead of starting over.
  import { player } from "../player.svelte";
  import Icon from "./Icon.svelte";
  import { t } from "../i18n.svelte";
  import { toast } from "../ui.svelte";

  /** `ref`: the source.ref this list plays under (see QueueSource). */
  // `cover`: instead of the round button in the corner, the whole (small) cover dims and is the
  // button: the playlists of the sidebar and of the start page.
  // Inline: the start page's CSS is at its quality-gate limit. The focus ring is white and inside:
  // the accent one would not show on a cover of that colour (the favourites).
  const COVER =
    "inset:0;width:100%;height:100%;padding:0;border-radius:var(--radius-sm);background:rgb(0 0 0/.55);color:#fff;box-shadow:none;transform:none;outline-color:#fff;outline-offset:-3px";
  let { ref, name, start, cover = false }: { ref: string; name: string; start: () => Promise<unknown>; cover?: boolean } = $props();

  /** A list with nothing to play, or a device that does not answer, doesn't leave it on "pause". */
  const START_TIMEOUT_MS = 2500;

  const current = $derived(player.source?.ref === ref);
  // The click shows at once: the tracks still have to be fetched, and with another tab or device
  // playing, its report still has to arrive.
  let starting = $state(false);
  const playing = $derived(starting || (current && player.playing));

  $effect(() => {
    if (starting && current && player.playing) starting = false;
  });

  async function onclick(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (starting) return;
    if (current) return player.toggle();
    starting = true;
    try {
      await start();
      setTimeout(() => (starting = false), START_TIMEOUT_MS);
    } catch {
      starting = false;
      toast(t("Fehlgeschlagen"));
    }
  }
</script>

<!-- A double click on it must not count for the row around it (which plays on a double click). -->
<button
  class="play"
  class:cover
  class:on={!cover && (current || starting)}
  style={cover ? COVER : undefined}
  aria-label={t(playing ? "{title} pausieren" : "{title} abspielen", { title: name })}
  {onclick}
  ondblclick={(e) => e.stopPropagation()}
>
  <Icon name={playing ? "pause" : "play"} size={cover ? 18 : 22} />
</button>

<style>
  .play {
    position: absolute;
    right: 10px;
    bottom: 10px;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 0;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--accent-contrast);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.35);
    opacity: 0;
    transform: translateY(6px);
    transition:
      opacity 0.15s,
      transform 0.15s;
    cursor: pointer;
  }
  :global(a:hover) .play,
  .play:focus-visible,
  .play.on {
    opacity: 1;
    transform: none;
  }
  @media (hover: none) {
    .play {
      display: none;
    }
  }
</style>
