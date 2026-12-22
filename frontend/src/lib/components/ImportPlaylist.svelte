<script lang="ts">
  // "Playlist importieren": a file the user exported (M3U/M3U8, CSV, XSPF) is matched with the
  // library by the server, shown as "34 von 40 gefunden" (ImportReview.svelte) and only then saved as
  // a playlist of their own. The file comes from the chooser, from a drop on the dialog, or from
  // outside (`file`: it was dropped on the Playlists page or on "Neue Playlist"). The logic is in
  // playlistImport.ts.
  import { untrack } from "svelte";
  import "../i18n/en.playlistImport";
  import { type Playlist } from "../api";
  import { t } from "../i18n.svelte";
  import { ACCEPT, fileDrop, readFile, saveOrExplain, type ImportPreview } from "../playlistImport";
  import Icon from "./Icon.svelte";
  import ImportReview from "./ImportReview.svelte";
  import Modal from "./Modal.svelte";

  let { ondone, file = null }: { ondone: (playlist: Playlist | null) => void; file?: File | null } = $props();

  let preview = $state<ImportPreview | null>(null);
  let name = $state("");
  let busy = $state<"reading" | "saving" | null>(null);
  let error = $state<string | null>(null);
  let over = $state(false);
  let input = $state<HTMLInputElement>();

  async function load(chosen: File | undefined) {
    error = null;
    busy = "reading";
    const result = await readFile(chosen);
    busy = null;
    if (result && "preview" in result) {
      preview = result.preview;
      name = preview.name;
    } else if (result) {
      error = result.error;
      if (input) input.value = ""; // the same file can be chosen again after it was fixed
    }
  }

  // A file that came with the dialog is read at once.
  $effect(() => {
    const first = untrack(() => file);
    if (first) void untrack(() => load(first));
  });

  async function save(trackIds: number[]) {
    busy = "saving";
    error = null;
    const result = await saveOrExplain(name, trackIds);
    if ("playlist" in result) return ondone(result.playlist);
    error = result.error;
    busy = null;
  }

  const zone = fileDrop({
    onactive: (on) => (over = on),
    onfile: (dropped) => {
      if (busy === null) void load(dropped ?? undefined);
    },
  });
</script>

<Modal title={t("Playlist importieren")} width={560} onclose={() => ondone(null)}>
  {#if preview}
    <ImportReview
      {preview}
      bind:name
      busy={busy === "saving"}
      {error}
      onsave={save}
      onback={() => ((preview = null), (error = null))}
      oncancel={() => ondone(null)}
    />
  {:else}
    <div class="new" role="presentation" ondragenter={zone.enter} ondragleave={zone.leave} ondragover={zone.over} ondrop={zone.drop}>
      <label class="drop" class:over class:reading={busy === "reading"} for="import-file">
        <Icon name="upload" size={30} />
        {#if busy === "reading"}
          <strong>{t("Titel werden abgeglichen …")}</strong>
        {:else}
          <strong>{over ? t("Zum Importieren loslassen") : t("Datei hierher ziehen")}</strong>
          <span class="muted">{t("oder klicken, um eine Datei zu wählen")}</span>
        {/if}
        <span class="formats" aria-hidden="true"><span>M3U</span><span>M3U8</span><span>CSV</span><span>XSPF</span></span>
        <input
          id="import-file"
          bind:this={input}
          type="file"
          accept={ACCEPT}
          onchange={(e) => load(e.currentTarget.files?.[0])}
          disabled={busy === "reading"}
        />
      </label>
      <p class="muted help">
        {t(
          "Eine Datei, die du selbst exportiert hast, z. B. mit Exportify oder TuneMyMusic. audium gleicht die Titel mit deiner Bibliothek ab, bevor etwas gespeichert wird. Dafür braucht es kein Internet.",
        )}
      </p>
      <p role="status" class="sr-only">{busy === "reading" ? t("Titel werden abgeglichen …") : ""}</p>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" class="btn ghost" onclick={() => ondone(null)}>{t("Abbrechen")}</button>
      </div>
    </div>
  {/if}
</Modal>

<style>
  .drop {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 28px 16px 20px;
    border: 2px dashed var(--surface-3, var(--surface-2));
    border-radius: 12px;
    background: var(--surface-1);
    color: var(--text);
    text-align: center;
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
  }
  .drop:hover,
  .drop.over {
    border-color: var(--accent);
    background: var(--surface-2);
  }
  .drop:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .drop.reading {
    cursor: progress;
  }
  .drop :global(svg) {
    color: var(--accent);
  }
  .drop input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: inherit;
  }
  .formats {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }
  .formats span {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text-muted);
    font-size: 0.75rem;
    font-weight: 600;
  }
  .help {
    margin: 0;
    font-size: 0.85rem;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    .drop {
      transition: none;
    }
  }
</style>
