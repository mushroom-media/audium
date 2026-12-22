<script lang="ts">
  // The shuffle button of a list page. While that list is in the queue it only switches the shuffle
  // mode (like the one in Now Playing) and the current track plays on. Otherwise it shows and switches
  // the remembered setting (like Spotify) without starting anything; "play" then follows it. Albums
  // always start in order: with `followsPref` false the button stays off and a click starts them shuffled.
  import { player } from "../player.svelte";
  import { playsFrom, shuffleClick, shuffleShown } from "../shuffleToggle";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  /** `ref`/`path`: the source this list plays under (see QueueSource, ShuffleTarget). */
  let {
    ref,
    path,
    disabled = false,
    start,
    followsPref = true,
  }: { ref?: string; path?: string; disabled?: boolean; start: () => void; followsPref?: boolean } = $props();

  const current = $derived(playsFrom(player.source, player.radio, { ref, path }));
  const on = $derived(shuffleShown(current, player.queue.shuffle, player.shufflePref, followsPref));
</script>

<button
  class="btn square toggle"
  class:on
  disabled={disabled && !current}
  onclick={() => shuffleClick(player, current, followsPref, start)}
  title={t("Zufällig abspielen")}
  aria-label={t("Zufällig abspielen")}
  aria-pressed={on}
>
  <Icon name="shuffle" size={18} />
</button>
