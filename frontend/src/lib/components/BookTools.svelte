<script lang="ts">
  // What only an audiobook has in "now playing": the sleep timer and the chapters.
  import { chapterIndex } from "../audiobook";
  import { book, cancelSleep, pickSleep } from "../book.svelte";
  import { t } from "../i18n.svelte";
  import { player } from "../player.svelte";
  import { SLEEP_MINUTES } from "../sleepTimer";
  import { chapterGoes } from "../audiobookUi";

  const current = $derived(chapterIndex(book.chapters, player.position));
  const left = $derived(book.sleep !== "off" && book.left !== null ? Math.max(1, Math.ceil(book.left / 60_000)) : null);
</script>

<div class="book-tools">
  <label class="sleep">
    <span>{t("Schlaf-Timer")}</span>
    <select value={book.sleep} onchange={pickSleep}>
      <option value="off">{t("Aus")}</option>
      {#each SLEEP_MINUTES as m (m)}<option value={String(m)}>{t("{n} Minuten", { n: m })}</option>{/each}
      <option value="chapter">{t("Bis zum Kapitelende")}</option>
    </select>
    {#if left !== null}<small aria-live="off">{t("noch {n} Min.", { n: left })}</small>{/if}
    {#if book.sleep !== "off"}<button class="btn small" onclick={cancelSleep}>{t("Ausschalten")}</button>{/if}
  </label>

  {#if book.chapters.length}
    <h3>{t("Kapitel")}</h3>
    <ol class="chapters">
      {#each book.chapters as c, i (c.position)}
        <li>
          <button class="chapter" class:current={i === current} aria-current={i === current ? "true" : undefined} onclick={chapterGoes(c)}>
            <span class="no">{i + 1}</span><span class="name">{c.title}</span>
          </button>
        </li>
      {/each}
    </ol>
  {/if}
</div>

<style>
  .book-tools {
    margin-top: 16px;
  }
  .sleep {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  h3 {
    margin: 16px 0 6px;
    font-size: 1rem;
  }
  .chapters {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 30vh;
    overflow-y: auto;
  }
  .chapter {
    display: flex;
    gap: 12px;
    width: 100%;
    padding: 8px 6px;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .chapter.current {
    color: var(--accent);
    font-weight: 600;
  }
  .no {
    min-width: 2ch;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
  }
</style>
