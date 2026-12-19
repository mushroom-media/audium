<script lang="ts">
  // The button row under the title of every list page (playlist, mix, favorites, radio, album, ...):
  // one template, so the buttons are always in the same places. Order: play, shuffle, the heart (only
  // where there is one: saving someone else's playlist, an album's favorite), download, and "…" last.
  // Everything else a page can do goes into that menu.
  import type { Snippet } from "svelte";
  import type { MenuSubject } from "../ui.svelte";
  import { t } from "../i18n.svelte";
  import DownloadStatusImpl from "./DownloadStatus.svelte";
  import Icon from "./Icon.svelte";
  import PlayToggle from "./PlayToggle.svelte";
  import ShuffleToggle from "./ShuffleToggle.svelte";

  // The app's only: the constant leaves it out of the web build.
  const DownloadStatus = import.meta.env.VITE_AUDIUM_APP === "1" ? DownloadStatusImpl : null;

  let {
    ref,
    disabled = false,
    play,
    shuffle,
    shuffleFollowsPref = true,
    heart,
    download,
    title,
    menuDisabled = false,
    openMenu,
  }: {
    /** The source this list plays under (QueueSource.ref). */
    ref: string;
    /** Nothing to play (an empty list). */
    disabled?: boolean;
    play: () => void;
    /** Starts the list in random order; without it there is no shuffle button (radio: endless anyway). */
    shuffle?: () => void;
    /** The shuffle button shows the remembered setting (false: an album, which always starts in order). */
    shuffleFollowsPref?: boolean;
    /** The page's heart (SaveHeart, or an album's Heart). */
    heart?: Snippet;
    /** What "download" fetches, and the key its progress is kept under. */
    download?: { subject: MenuSubject; key: string };
    /** The list's name, for the menu button's label. */
    title: string;
    menuDisabled?: boolean;
    openMenu: (e: MouseEvent) => void;
  } = $props();
</script>

<div class="header-actions">
  <PlayToggle {ref} {disabled} start={play} />
  {#if shuffle}<ShuffleToggle {ref} {disabled} start={shuffle} followsPref={shuffleFollowsPref} />{/if}
  {#if heart}{@render heart()}{/if}
  {#if DownloadStatus && download}<DownloadStatus subject={download.subject} key={download.key} />{/if}
  <button
    class="icon-btn"
    title={t("Mehr")}
    aria-label={t("Mehr zu {title}", { title })}
    aria-haspopup="menu"
    aria-expanded="false"
    disabled={menuDisabled}
    onclick={openMenu}
  >
    <Icon name="more" size={20} />
  </button>
</div>

<style>
  .header-actions {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
</style>
