<script lang="ts">
  // "Playlist importieren": a file the user exported (M3U/M3U8, CSV, XSPF) is matched with the
  // library by the server, shown as "34 von 40 gefunden" (ImportReview.svelte) and only then saved as
  // a playlist of their own. The logic is in playlistImport.ts.
  import "../i18n/en.playlistImport";
  import { ApiError, type Playlist } from "../api";
  import { t } from "../i18n.svelte";
  import { saveImport, uploadPreview, type ImportPreview } from "../playlistImport";
  import ImportReview from "./ImportReview.svelte";
  import Modal from "./Modal.svelte";

  let { ondone }: { ondone: (playlist: Playlist | null) => void } = $props();

  let preview = $state<ImportPreview | null>(null);
  let name = $state("");
  let busy = $state<"reading" | "saving" | null>(null);
  let error = $state<string | null>(null);

  async function read(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    error = null;
    busy = "reading";
    try {
      preview = await uploadPreview(file);
      name = preview.name;
    } catch (err) {
      error = (err as Error).message;
      input.value = ""; // the same file can be chosen again after it was fixed
    } finally {
      busy = null;
    }
  }

  async function save(trackIds: number[]) {
    busy = "saving";
    error = null;
    try {
      ondone(await saveImport(name, trackIds));
    } catch (err) {
      error = err instanceof ApiError ? err.message : t("Speichern fehlgeschlagen");
      busy = null;
    }
  }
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
    <div class="new">
      <p class="muted">
        {t(
          "Wähle eine Datei, die du selbst exportiert hast: M3U/M3U8, CSV (z. B. von Exportify oder TuneMyMusic) oder XSPF. audium gleicht die Titel mit deiner Bibliothek ab, bevor etwas gespeichert wird. Dafür braucht es kein Internet.",
        )}
      </p>
      <label class="muted" for="import-file">{t("Datei")}</label>
      <input id="import-file" type="file" accept=".m3u,.m3u8,.csv,.tsv,.txt,.xspf" onchange={read} disabled={busy === "reading"} />
      <p role="status" class="muted">{busy === "reading" ? t("Titel werden abgeglichen …") : ""}</p>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button type="button" class="btn ghost" onclick={() => ondone(null)}>{t("Abbrechen")}</button>
      </div>
    </div>
  {/if}
</Modal>
