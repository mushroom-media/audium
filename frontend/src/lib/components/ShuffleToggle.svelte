<script lang="ts">
  // The shuffle button of an album, playlist or artist page: while that list is in the queue it
  // only switches the shuffle mode (like the one in Now Playing) and the current track plays on;
  // otherwise it starts the list in random order.
  import { player } from "../player.svelte";
  import { playsFrom } from "../shuffleToggle";
  import { t } from "../i18n.svelte";
  import Icon from "./Icon.svelte";

  /** `ref`/`path`: the source this list plays under (see QueueSource, ShuffleTarget). */
  let { ref, path, disabled = false, start }: { ref?: string; path?: string; disabled?: boolean; start: () => void } = $props();

  const current = $derived(playsFrom(player.source, player.radio, { ref, path }));
  const on = $derived(current && player.queue.shuffle);
</script>

<button
  class="btn square toggle"
  class:on
  disabled={disabled && !current}
  onclick={() => (current ? player.toggleShuffle() : start())}
  title={t("Zufällig abspielen")}
  aria-label={t("Zufällig abspielen")}
  aria-pressed={on}
>
  <Icon name="shuffle" size={18} />
</button>

<style>
  .on {
    color: var(--accent);
  }
</style>
