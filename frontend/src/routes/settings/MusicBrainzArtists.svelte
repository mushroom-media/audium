<script lang="ts">
  // The switches for asking MusicBrainz about each artist and ListenBrainz for the country of the ones
  // MusicBrainz names none for (Einstellungen > Schnittstellen, backend services/artist_musicbrainz.py and
  // artist_country_lb.py): what they send, and how far they are.
  import { t } from "../../lib/i18n.svelte";

  let {
    on,
    known,
    withGenres,
    withCountry,
    pending,
    onchange,
    lbOn,
    lbKnown,
    lbPending,
    onlbchange,
  }: {
    on: boolean;
    known: number;
    withGenres: number;
    withCountry: number;
    pending: number;
    onchange: (on: boolean) => void;
    lbOn: boolean;
    lbKnown: number;
    lbPending: number;
    onlbchange: (on: boolean) => void;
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
<label class="set-row">
  <span class="set-label">
    <strong>{t("ListenBrainz: Herkunftsland der Künstler")}</strong>
    <small>
      {t(
        "Fragt für Künstler, bei denen MusicBrainz kein Land nennt, das Herkunftsland bei listenbrainz.org ab. Es gilt nur, wo sonst keines bekannt ist: ein von Hand gesetztes Land und das von MusicBrainz gehen vor. Gesendet werden nur MusicBrainz-IDs, nie ein Name, nichts über die Nutzer. Mit den Ländern entstehen unter Entdecken > Länder die Playlists „Musik aus …“.",
      )}
      {#if lbKnown}<br />{t("{n} Künstler haben ihr Land von ListenBrainz.", { n: lbKnown })}{/if}
      {#if lbPending}<br />{t("Noch {n} Künstler offen.", { n: lbPending })}{/if}
    </small>
  </span>
  <input type="checkbox" class="toggle" checked={lbOn} onchange={(e) => onlbchange(e.currentTarget.checked)} />
</label>
