<script lang="ts">
  // The switch for asking MusicBrainz about each artist (Einstellungen > Schnittstellen, backend
  // services/artist_musicbrainz.py): what it sends, and how far it is.
  import { t } from "../../lib/i18n.svelte";

  let {
    on,
    known,
    withGenres,
    withCountry,
    pending,
    onchange,
  }: {
    on: boolean;
    known: number;
    withGenres: number;
    withCountry: number;
    pending: number;
    onchange: (on: boolean) => void;
  } = $props();
</script>

<label class="set-row">
  <span class="set-label">
    <strong>{t("MusicBrainz: Genres der Künstler")}</strong>
    <small>
      {t(
        "Holt die Genres und das Herkunftsland jedes Künstlers von musicbrainz.org und zeigt sie auf der Künstlerseite. Gesendet wird die MusicBrainz-ID des Künstlers, bei Künstlern ohne ID in den Tags der Name, nichts über die Nutzer. Etwa eine Anfrage pro Sekunde im Hintergrund. Die Genres aus den Tags der Titel bleiben unverändert, ein von Hand gesetztes Land auch.",
      )}
      {#if known}<br />{t("Bisher für {n} Künstler abgefragt, {m} davon mit Genres.", { n: known, m: withGenres })}{/if}
      {#if withCountry}<br />{t("{n} Künstler haben ein Herkunftsland.", { n: withCountry })}{/if}
      {#if pending}<br />{t("Noch {n} Künstler offen.", { n: pending })}{/if}
    </small>
  </span>
  <input type="checkbox" class="toggle" checked={on} onchange={(e) => onchange(e.currentTarget.checked)} />
</label>
