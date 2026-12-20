<script lang="ts">
  // Who made the artist's picture and under which licence: a picture from Wikimedia Commons is shown
  // with it (the licences ask for it). The links open the licence and the file's page.
  import type { ImageCredit } from "../api";
  import "../i18n/en.artistImages";
  import { t } from "../i18n.svelte";

  let { credit }: { credit: ImageCredit } = $props();
</script>

<p class="credit">
  {t("Foto:")}
  {#if credit.author}{credit.author},{/if}
  {#if credit.license_url}<a href={credit.license_url} target="_blank" rel="noopener noreferrer">{credit.license}</a>{:else}{credit.license}{/if},
  {#if credit.page_url}<a href={credit.page_url} target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>{:else}Wikimedia Commons{/if}
</p>

<style>
  .credit {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  a {
    color: inherit;
    text-decoration: underline;
  }
</style>
