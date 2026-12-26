<script lang="ts">
  // Fetching missing album covers from the Cover Art Archive (Einstellungen > Schnittstellen, backend
  // services/album_cover_scan.py): the connection, the choice to run it for new albums by itself, the buttons that
  // start and cancel it, its progress (a progress bar with a status line for screen readers) and, after a run, the
  // list of albums that still have no cover, each with a link to the album where the manual search is.
  import type { AlbumCoverMissing, AlbumCoversProgress } from "../../lib/api";
  import {
    cancelAlbumCovers,
    needsReload,
    nextList,
    percentOf,
    runLine,
    startAlbumCovers,
    statusText,
    unknownSize,
    watchProgress,
  } from "../../lib/albumCovers";
  import { untrack } from "svelte";
  import { href } from "../../lib/router.svelte";
  import { t } from "../../lib/i18n.svelte";

  type Key = "album_covers_online" | "album_covers_online_auto";
  // `state` and `missing`: what the page already knows (the first answer of the server replaces them).
  let {
    on,
    auto,
    onchange,
    state: known = null,
    missing = { items: [], total: 0 },
  }: {
    on: boolean;
    auto: boolean;
    onchange: (key: Key, on: boolean) => Promise<void>;
    state?: AlbumCoversProgress | null;
    missing?: { items: AlbumCoverMissing[]; total: number };
  } = $props();

  let progress = $state<AlbumCoversProgress | null>(untrack(() => known));
  let watcher: ReturnType<typeof watchProgress> | undefined;
  let busy = $state(false);
  let list = $state<AlbumCoverMissing[]>(untrack(() => missing.items));
  let listTotal = $state(untrack(() => missing.total));

  const line = $derived(progress ? runLine(progress) : null);
  const percent = $derived(progress ? percentOf(progress) : 0);
  const idle = $derived(!progress?.running);
  const unknown = $derived(unknownSize(progress));

  $effect(() => {
    watcher = watchProgress((p) => (progress = p));
    return () => watcher?.stop();
  });

  // The list is loaded when the card shows it, and again when a run has ended.
  let lastRunning = false;
  $effect(() => {
    const running = !!progress?.running;
    if (!on || !progress) return;
    // untrack: loading the list must not start the effect again
    if (
      needsReload(
        running,
        lastRunning,
        untrack(() => list.length > 0),
      )
    )
      void fill([]);
    lastRunning = running;
  });

  async function fill(have: AlbumCoverMissing[]) {
    const next = await nextList(have);
    if (next) {
      list = next.items;
      listTotal = next.total;
    }
  }

  async function change(key: Key, value: boolean) {
    await onchange(key, value);
    watcher?.refresh();
  }

  async function start(full: boolean) {
    busy = true;
    progress = (await startAlbumCovers(full)) ?? progress;
    busy = false;
    watcher?.refresh();
  }

  async function cancel() {
    busy = true;
    progress = (await cancelAlbumCovers()) ?? progress;
    busy = false;
  }
</script>

<label class="set-row">
  <span class="set-label">
    <strong>{t("Fehlende Albumcover aus dem Netz holen")}</strong>
    <small>
      {t(
        "Sucht für Alben ohne Cover eines bei MusicBrainz und im Cover Art Archive und nimmt nur sichere Treffer. Gesendet werden nur Albumtitel, Albumkünstler, Titelzahl und MusicBrainz-IDs, nichts über die Nutzer. Etwa eine Anfrage pro Sekunde. Ein Cover aus dem Musikordner oder ein hochgeladenes hat immer Vorrang; die Dateien im Musikordner werden nie verändert.",
      )}
    </small>
  </span>
  <input type="checkbox" class="toggle" checked={on} onchange={(e) => change("album_covers_online", e.currentTarget.checked)} />
</label>
{#if on}
  <label class="set-row">
    <span class="set-label">
      <strong>{t("Für neue Alben automatisch")}</strong>
      <small>{t("Aus: Die Suche läuft nur, wenn du sie hier startest.")}</small>
    </span>
    <input type="checkbox" class="toggle" checked={auto} onchange={(e) => change("album_covers_online_auto", e.currentTarget.checked)} />
  </label>
  <div class="set-row stack">
    <span class="set-label">
      <strong>{t("Albumcover jetzt suchen")}</strong>
      <small>
        {#if progress}{t("{n} Alben haben kein Cover.", { n: progress.missing })}{/if}
        {t("„Alle neu prüfen“ fragt auch die Alben ohne sicheren Treffer noch einmal.")}
      </small>
    </span>
    <span class="buttons">
      <button class="btn" disabled={busy || !idle} onclick={() => start(false)}>{t("Suchen")}</button>
      <button class="btn ghost" disabled={busy || !idle} onclick={() => start(true)}>{t("Alle neu prüfen")}</button>
      <button class="btn ghost" disabled={busy || idle} onclick={cancel}>{t("Abbrechen")}</button>
    </span>
    {#if progress?.running || line}
      <div
        class="set-progress"
        role="progressbar"
        aria-label={t("Albumcover jetzt suchen")}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={unknown ? undefined : percent}
      >
        <div style:width="{unknown ? 100 : percent}%" class:indeterminate={unknown}></div>
      </div>
      <small role="status" class="line">{line}</small>
    {/if}
  </div>
  {#if listTotal}
    <div class="set-row stack">
      <h3 class="list-title">{t("Ohne Cover ({n})", { n: listTotal })}</h3>
      <ul class="missing">
        {#each list as album (album.id)}
          <li>
            <a href={href(`/albums/${album.id}`)}>{album.title}</a>
            <span class="by">{album.artist}</span>
            <small>{statusText(album)}</small>
          </li>
        {/each}
      </ul>
      {#if list.length < listTotal}
        <button class="btn ghost" onclick={() => fill(list)}>{t("Mehr laden")}</button>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .stack {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .line {
    color: var(--text-muted);
  }
  .list-title {
    margin: 0;
    font-size: 1rem;
  }
  .missing {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 320px;
    overflow: auto;
  }
  .missing li {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    padding: 6px 0;
  }
  .missing a {
    color: inherit;
    text-decoration: underline;
  }
  .by,
  small {
    color: var(--text-muted);
  }
</style>
