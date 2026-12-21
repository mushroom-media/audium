<script lang="ts">
  // The second step of "Playlist importieren": what was found in the library, the unsure matches to
  // confirm, the missing ones. Styles: NewPlaylist's (.new, dialogs.css), so nothing is added to the
  // start of the app.
  import "../i18n/en.playlistImport";
  import { credit, keptTracks, unsureAt, type ImportPreview } from "../playlistImport";
  import { plural } from "../format";
  import { t } from "../i18n.svelte";

  let {
    preview,
    name = $bindable(),
    busy,
    error,
    onsave,
    onback,
    oncancel,
  }: {
    preview: ImportPreview;
    name: string;
    busy: boolean;
    error: string | null;
    /** The track ids to save, in order. */
    onsave: (trackIds: number[]) => void;
    onback: () => void;
    oncancel: () => void;
  } = $props();

  /** Unsure matches the user took the tick off (by position in the file). */
  let dropped = $state<number[]>([]);
  let showFound = $state(false);
  let showMissing = $state(false);
  let nameInput = $state<HTMLInputElement>();

  const unsure = $derived(unsureAt(preview));
  const droppedSet = $derived(new Set(dropped));
  const kept = $derived(keptTracks(preview, droppedSet));

  // The focus follows the dialog to its second step.
  $effect(() => nameInput?.focus());

  const toggle = (i: number, on: boolean) => (dropped = on ? dropped.filter((d) => d !== i) : [...dropped, i]);
</script>

<form
  class="new"
  onsubmit={(e) => {
    e.preventDefault();
    if (!busy && kept.length) onsave(kept);
  }}
>
  <input class="full" bind:this={nameInput} bind:value={name} maxlength="200" aria-label={t("Name")} placeholder={t("Name der Playlist")} />
  <p role="status">
    <strong>{t("{found} von {total} gefunden", { found: preview.found + preview.unsure, total: preview.total })}</strong>
    {#if preview.unsure}<span class="muted"> · {t("{n} davon bitte prüfen", { n: preview.unsure })}</span>{/if}
  </p>

  {#if unsure.length}
    <div class="preview">
      <div class="preview-head">
        <strong>{t("Bitte prüfen")}</strong>
        <button type="button" class="link" onclick={() => (dropped = dropped.length ? [] : [...unsure])}>
          {dropped.length ? t("Alle wählen") : t("Alle abwählen")}
        </button>
      </div>
      <p class="hint">
        {t(
          "Diese Titel sind anders geschrieben als in der Datei (z. B. „Remastered“) oder heißen gleich wie andere in mehreren Ordnern. Nimm den Haken weg, wenn es nicht der richtige Titel ist.",
        )}
      </p>
      <ul class="tracks">
        {#each unsure as i (i)}
          {@const entry = preview.entries[i]}
          <li>
            <input type="checkbox" id="unsure-{i}" checked={!droppedSet.has(i)} onchange={(ev) => toggle(i, ev.currentTarget.checked)} />
            <label class="what" for="unsure-{i}">
              <span class="title">{credit(entry)}</span>
              <small>{t("Gefunden: {track}", { track: credit(entry.track!) })}</small>
            </label>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if preview.missing}
    <details class="preview" ontoggle={(ev) => (showMissing = ev.currentTarget.open)}>
      <summary>{t("Nicht gefunden: {n}", { n: preview.missing })}</summary>
      {#if showMissing}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <ul class="tracks" tabindex="0" aria-label={t("Nicht gefundene Titel")}>
          {#each preview.entries.filter((e) => e.status === "missing") as entry, i (i)}
            <li><span class="what"><span class="title">{credit(entry)}</span></span></li>
          {/each}
        </ul>
      {/if}
    </details>
  {/if}

  {#if preview.found}
    <details class="preview" ontoggle={(ev) => (showFound = ev.currentTarget.open)}>
      <summary>{t("Sicher gefunden: {n}", { n: preview.found })}</summary>
      {#if showFound}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <ul class="tracks" tabindex="0" aria-label={t("Sicher gefundene Titel")}>
          {#each preview.entries.filter((e) => e.status === "found") as entry, i (i)}
            <li><span class="what"><span class="title">{credit(entry.track!)}</span></span></li>
          {/each}
        </ul>
      {/if}
    </details>
  {/if}

  {#if !kept.length}
    <p class="muted">
      {t("Kein Titel gefunden. Prüfe, ob die Datei zu deiner Bibliothek passt: Künstler und Titel müssen so in den Tags stehen wie in der Datei.")}
    </p>
  {/if}
  {#if error}<p class="err" role="alert">{error}</p>{/if}

  <div class="buttons">
    <button type="button" class="btn ghost" onclick={oncancel}>{t("Abbrechen")}</button>
    <button type="button" class="btn ghost" onclick={onback}>{t("Andere Datei")}</button>
    <button class="btn primary" disabled={busy || !kept.length}>{t("Erstellen mit {n}", { n: plural(kept.length, "Titel", "Titel") })}</button>
  </div>
</form>

<style>
  /* three buttons do not fit side by side in a 320 px window */
  .buttons {
    flex-wrap: wrap;
  }
</style>
