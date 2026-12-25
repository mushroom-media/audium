<script lang="ts">
  // A book that was started: the cover continues it where the user left off, the title leads to the book.
  import { progressPercent, resumeOf, type ContinueItem } from "../audiobook";
  import { duration } from "../format";
  import { t } from "../i18n.svelte";
  import { href } from "../router.svelte";
  import Cover from "./Cover.svelte";

  let { item }: { item: ContinueItem } = $props();
  // The place is in one track; the book's length is the sum of its tracks, so the bar shows the book's progress only for one-track books.
  const percent = $derived(item.album.track_count === 1 ? progressPercent(item.position_ms, item.album.duration_ms) : null);
</script>

<div class="card">
  <button class="art" onclick={resumeOf(item)} aria-label={t("{title} weiterhören ab {pos}", { title: item.album.title, pos: duration(item.position_ms) })}>
    <Cover hash={item.album.cover} alt="" portrait />
  </button>
  <a class="title" href={href(`/albums/${item.album.id}`)}>{item.album.title}</a>
  <div class="sub">{t("Hörbuch")} · {item.album.artist}</div>
  {#if percent !== null}<div class="bar" aria-hidden="true"><i style:width="{percent}%"></i></div>{/if}
</div>

<style>
  .card {
    min-width: 0;
  }
  .art {
    display: flex;
    width: 100%;
    aspect-ratio: 1;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .title {
    display: block;
    margin-top: 10px;
    font-weight: 550;
    font-size: 0.92rem;
    color: inherit;
    text-decoration: none;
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
  .bar {
    height: 3px;
    margin-top: 6px;
    border-radius: 2px;
    background: var(--surface-2);
  }
  .bar i {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
  }
</style>
