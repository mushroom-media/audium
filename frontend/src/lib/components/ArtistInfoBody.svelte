<script lang="ts">
  // The inside of the info dialog of an artist (ArtistInfo.svelte): where the artist comes from (and,
  // when that is missing, why and what to do), the way for an admin to set it by hand, and the genres.
  import type { ArtistInfo } from "../api";
  import { countrySource, noCountryHint } from "../artistInfo";
  import { countryOptions } from "../countries";
  import { countryName } from "../discoverGroups";
  import { locale, t } from "../i18n.svelte";

  let {
    info,
    admin,
    busy,
    pick = $bindable(""),
    onsave,
  }: { info: ArtistInfo; admin: boolean; busy: boolean; pick?: string; onsave: (country: string | null) => void } = $props();
  const options = $derived(countryOptions(locale()));
</script>

<h3>{t("Herkunftsland")}</h3>
{#if info.country}
  <p class="country">{countryName(info.country, locale())} <small>({countrySource(info)})</small></p>
{:else}
  <p class="muted">{noCountryHint(info, admin)}</p>
{/if}
{#if admin}
  <div class="edit">
    <label for="artist-country">{t("Land von Hand setzen")}</label>
    <select id="artist-country" bind:value={pick} disabled={busy}>
      <option value="" disabled>{t("Land wählen …")}</option>
      {#each options as o (o.code)}<option value={o.code}>{o.name}</option>{/each}
    </select>
    <button class="btn" disabled={busy || !pick || (pick === info.country && info.country_source === "manual")} onclick={() => onsave(pick)}>
      {t("Speichern")}
    </button>
    {#if info.country_source === "manual"}
      <button class="btn ghost" disabled={busy} onclick={() => onsave(null)}>{t("Von Hand gesetztes Land entfernen")}</button>
    {/if}
  </div>
{/if}

<h3>{t("Genres")}</h3>
{#if info.genres.length}
  <ul class="chips" aria-label={t("Genres laut MusicBrainz")}>
    {#each info.genres as g (g.name)}<li class="chip">{g.name}</li>{/each}
  </ul>
{:else}
  <p class="muted">{t("Keine.")}</p>
{/if}
