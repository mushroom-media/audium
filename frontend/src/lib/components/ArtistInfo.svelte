<script lang="ts">
  // "Info" from the menu of an artist: where the artist comes from, and its genres. An admin can set or
  // correct the country by hand here: that one stays, MusicBrainz never overwrites it; "Von Hand
  // gesetztes Land entfernen" lets MusicBrainz answer again (services/artist_musicbrainz.py). It loads
  // only when it opens (Overlays.svelte).
  import { untrack } from "svelte";
  import { get, type ArtistInfo } from "../api";
  import { saveCountry } from "../artistInfo";
  import { t } from "../i18n.svelte";
  import { isDemo, session } from "../session.svelte";
  import { can } from "../source.svelte";
  import ArtistInfoBody from "./ArtistInfoBody.svelte";
  import Modal from "./Modal.svelte";

  let { artist, onclose }: { artist: { id: number; name: string }; onclose: () => void } = $props();

  // One artist for the dialog's life: it opens anew for another one (Overlays.svelte).
  const id = untrack(() => artist.id);
  const admin = can("admin") && session.user?.role === "admin" && !isDemo();
  let info = $state<ArtistInfo | null>(null);
  let failed = $state(false);
  let busy = $state(false);
  let pick = $state("");

  get<ArtistInfo>(`/artists/${id}/info`).then(
    (i) => {
      info = i;
      pick = i.country ?? "";
    },
    () => (failed = true),
  );

  async function save(country: string | null) {
    busy = true;
    if (await saveCountry(id, country)) onclose();
    busy = false;
  }
</script>

<Modal title={t("Info: {name}", { name: artist.name })} {onclose} width={480}>
  <div class="track-info artist-info">
    {#if failed}
      <p class="muted">{t("Die Infos konnten nicht geladen werden.")}</p>
    {:else if !info}
      <p class="muted" role="status">{t("Lädt …")}</p>
    {:else}
      <ArtistInfoBody {info} {admin} {busy} bind:pick onsave={save} />
    {/if}
    <div class="actions"><button class="btn" onclick={onclose}>{t("Schließen")}</button></div>
  </div>
</Modal>
