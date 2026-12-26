<script lang="ts">
  // Admin: an album's cover (on the device's own music: the user, and with no online search, since
  // that source never connects to the internet). "Online suchen" asks MusicBrainz and the Cover Art Archive (only on
  // that click; nothing is stored before "Übernehmen"); with nothing found, title and artist can be
  // changed for another search. "Eigenes hochladen" takes an own image, "Löschen" brings back the
  // cover from the folder or the files. The music files are never changed: the server keeps the
  // image in its cover store (services/album_covers.py). One dialog, not a sub-menu: it loads only
  // when it opens (Overlays.svelte), so the start page does not carry it.
  import { ApiError, del, get, post, put, type AlbumCoverOut, type AlbumCoverSearch, type AlbumDetail } from "../api";
  import { shrinkImage } from "../shrinkImage";
  import { toast, ui } from "../ui.svelte";
  import { t } from "../i18n.svelte";
  import { localPlayer } from "../player.svelte";
  import { ownCovers } from "../source.svelte";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import { untrack } from "svelte";

  let { album, onclose }: { album: { id: number; title: string; artist: string }; onclose: () => void } = $props();

  // One album for the dialog's life: it opens anew for another one (Overlays.svelte).
  const id = untrack(() => album.id);
  const url = `/albums/${id}/cover`;
  let title = $state("");
  let artist = $state("");
  let result = $state<AlbumCoverSearch | null>(null);
  let custom = $state(false);
  let busy = $state(false);
  let fileInput: HTMLInputElement;
  // The device's own music: no search (nothing is sent anywhere), a picture from the system's dialog.
  const device = ownCovers();

  get<AlbumDetail>(`/albums/${id}`).then(
    (a) => (custom = !!a.custom_cover || a.cover_source === "online"),
    () => {},
  );

  async function run(fn: () => Promise<unknown>, done?: string) {
    busy = true;
    try {
      await fn();
      if (done) {
        ui.coverChanged++;
        void localPlayer.refreshAlbumCover(id);
        toast(done);
        onclose();
      }
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    } finally {
      busy = false;
    }
  }

  /** Without fields: the album as it is, with its MusicBrainz id if the tags have one. */
  const search = (fields = {}) =>
    run(async () => {
      result = await post<AlbumCoverSearch>(`${url}/search`, fields);
      ({ title, artist } = result);
    });

  function onFile() {
    const file = fileInput.files?.[0];
    if (file) run(async () => post<AlbumCoverOut>(url, await shrinkImage(file)), t("Cover geändert"));
  }
</script>

<Modal title={t("Albumcover")} {onclose} width={460}>
  <div class="album-cover">
    <div class="row">
      {#if !device}
        <button class="btn" disabled={busy} onclick={() => search()}><Icon name="search" size={18} /> {t("Online suchen")}</button>
      {/if}
      <button class="btn" disabled={busy} onclick={() => fileInput.click()}>
        <Icon name="upload" size={18} />
        {device ? t("Eigenes Bild wählen") : t("Eigenes hochladen")}
      </button>
      <!-- Greyed out without a cover set by hand: there is nothing to remove. -->
      <button class="btn ghost" disabled={busy || !custom} onclick={() => run(() => del(url), t("Cover zurückgesetzt"))}>
        {device ? t("Entfernen") : t("Löschen")}
      </button>
      <input bind:this={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onchange={onFile} />
    </div>
    {#if device}
      <p class="note">{t("Das Bild bleibt auf diesem Gerät. Deine Musikdateien werden nicht verändert.")}</p>
    {:else}
      <p class="note">{t("Die Suche schickt Titel und Künstler an MusicBrainz.")}</p>
    {/if}
    <!-- Always there, so screen readers announce the text when it appears. -->
    <p class="note" role="status">{result && !result.found ? t("Nichts gefunden.") : ""}</p>
    {#if result?.found}
      {@const f = result.found}
      <div class="found">
        <img src={f.preview} alt={t("Cover von {album}", { album: f.title })} width="240" height="240" />
        <span class="note">{f.title} – {f.artist}{f.year ? ` (${f.year})` : ""}</span>
        <button class="btn primary" disabled={busy} onclick={() => run(() => put(`${url}/online`, { mbid: f.mbid }), t("Cover geändert"))}>
          {t("Übernehmen")}
        </button>
      </div>
    {:else if result}
      <form
        class="row"
        onsubmit={(e) => {
          e.preventDefault();
          search({ title, artist });
        }}
      >
        <input class="full" bind:value={title} maxlength="300" required aria-label={t("Titel")} placeholder={t("Titel")} />
        <input class="full" bind:value={artist} maxlength="300" aria-label={t("Künstler")} placeholder={t("Künstler")} />
        <button class="btn" disabled={busy}>{t("Suchen")}</button>
      </form>
    {/if}
  </div>
</Modal>

<style>
  .album-cover {
    display: grid;
    gap: 10px;
  }
  .note {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }
  .found {
    display: grid;
    justify-items: center;
    text-align: center;
    gap: 8px;
  }
  img {
    width: 240px;
    height: 240px;
    object-fit: cover;
    border-radius: var(--radius-sm);
  }
</style>
