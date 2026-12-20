<script lang="ts">
  // The lookup of artist pictures from Wikimedia Commons (Einstellungen > Schnittstellen, backend
  // services/artist_images.py): the connection, the choice to run it for new artists by itself, the
  // buttons that start it by hand, and how far it is. It needs the MusicBrainz connection too: that is
  // how the artist is known for sure before a picture is taken.
  import type { ArtistImagesProgress } from "../../lib/api";
  import { progressLines, startArtistImages, watchProgress } from "../../lib/artistImages";
  import { t } from "../../lib/i18n.svelte";

  type Key = "wikimedia_images" | "wikimedia_images_auto";
  let { on, auto, musicbrainz, onchange }: { on: boolean; auto: boolean; musicbrainz: boolean; onchange: (key: Key, on: boolean) => Promise<void> } = $props();

  let progress = $state<ArtistImagesProgress | null>(null);
  let watcher: ReturnType<typeof watchProgress> | undefined;
  let busy = $state(false);
  const ready = $derived(on && musicbrainz);

  $effect(() => {
    watcher = watchProgress((p) => (progress = p));
    return () => watcher?.stop();
  });

  async function change(key: Key, value: boolean) {
    await onchange(key, value);
    watcher?.refresh();
  }

  async function start(full: boolean) {
    busy = true;
    progress = (await startArtistImages(full)) ?? progress;
    busy = false;
    watcher?.refresh();
  }
</script>

<label class="set-row">
  <span class="set-label">
    <strong>{t("Wikimedia Commons: Bilder der Künstler")}</strong>
    <small>
      {t(
        "Holt zu jedem Künstler, den audium sicher bestimmen kann, das Bild von Wikimedia Commons (über Wikidata). Gesendet werden nur MusicBrainz-IDs und Dateinamen, nichts über die Nutzer. Etwa eine Anfrage pro Sekunde. Es zählt nur ein sicherer Treffer; sonst bleibt das Albumcover. Autor und Lizenz stehen auf der Künstlerseite. Ein hochgeladenes Bild und eine Datei artist.jpg im Künstlerordner haben Vorrang.",
      )}
      {#if on && !musicbrainz}<br /><b>{t("Dafür muss auch die Verbindung zu MusicBrainz an sein (oben).")}</b>{/if}
    </small>
  </span>
  <input type="checkbox" class="toggle" checked={on} onchange={(e) => change("wikimedia_images", e.currentTarget.checked)} />
</label>
{#if on}
  <label class="set-row">
    <span class="set-label">
      <strong>{t("Für neue Künstler automatisch")}</strong>
      <small>{t("Aus: Die Suche läuft nur, wenn du sie hier startest.")}</small>
    </span>
    <input type="checkbox" class="toggle" checked={auto} onchange={(e) => change("wikimedia_images_auto", e.currentTarget.checked)} />
  </label>
  <div class="set-row">
    <span class="set-label">
      <strong>{t("Bilder jetzt suchen")}</strong>
      <small>
        {t("Fragt nur Künstler ohne Bild. „Alle neu prüfen“ fragt auch die ohne sicheren Treffer noch einmal.")}
        {#each progress ? progressLines(progress) : [] as line (line)}<br />{line}{/each}
      </small>
    </span>
    <span class="buttons">
      <button class="btn" disabled={!ready || busy || progress?.running} onclick={() => start(false)}>{t("Suchen")}</button>
      <button class="btn ghost" disabled={!ready || busy || progress?.running} onclick={() => start(true)}>{t("Alle neu prüfen")}</button>
    </span>
  </div>
{/if}

<style>
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
