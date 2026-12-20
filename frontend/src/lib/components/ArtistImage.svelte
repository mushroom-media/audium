<script lang="ts">
  // Admin: "Künstlerbild" from the menu of an artist. Shows where the picture comes from (and its
  // credit when it is from Wikimedia Commons), takes an own one (it comes before everything and is
  // never replaced by the lookup), removes it (the artist is then left alone by the lookup, and an
  // artist.jpg in the music folder, which is never touched, is not shown) and lifts that again. The
  // server checks the admin again (services/artist_images.py). It loads only when it opens
  // (Overlays.svelte); what it does is in artistImageDialog.svelte.ts.
  import { untrack } from "svelte";
  import { ArtistImageDialog } from "../artistImageDialog.svelte";
  import { t } from "../i18n.svelte";
  import ArtistImageBody from "./ArtistImageBody.svelte";
  import Modal from "./Modal.svelte";

  let { artist, onclose }: { artist: { id: number; name: string }; onclose: () => void } = $props();

  // One artist for the dialog's life: it opens anew for another one (Overlays.svelte).
  const dialog = untrack(() => new ArtistImageDialog(artist.id, artist.name));
</script>

<Modal title={t("Künstlerbild: {name}", { name: dialog.name })} {onclose} width={460}>
  <div class="artist-image">
    {#if dialog.failed}
      <p class="note">{t("Das Künstlerbild konnte nicht geladen werden.")}</p>
    {:else if !dialog.current}
      <p class="note" role="status">{t("Lädt …")}</p>
    {:else}
      <ArtistImageBody image={dialog.current} busy={dialog.busy} onupload={dialog.upload} onremove={dialog.remove} onsearch={dialog.searchAgain} />
    {/if}
    <div class="actions"><button class="btn" onclick={onclose}>{t("Schließen")}</button></div>
  </div>
</Modal>

<style>
  .artist-image {
    display: grid;
    gap: 12px;
  }
  .note {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.88rem;
  }
</style>
