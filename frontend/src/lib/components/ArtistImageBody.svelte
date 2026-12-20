<script lang="ts">
  // The inside of the artist picture dialog (ArtistImage.svelte): the picture with where it comes
  // from, its credit and why there is none, and what an admin can do with it.
  import type { ArtistImageState } from "../api";
  import { lookupHint, sourceText } from "../artistImage";
  import { t } from "../i18n.svelte";
  import ArtistCredit from "./ArtistCredit.svelte";
  import Cover from "./Cover.svelte";
  import Icon from "./Icon.svelte";

  let {
    image,
    busy,
    onupload,
    onremove,
    onsearch,
  }: {
    image: ArtistImageState;
    busy: boolean;
    onupload: (file: File) => void;
    onremove: () => void;
    onsearch: () => void;
  } = $props();
  let fileInput = $state<HTMLInputElement>();
  const hint = $derived(lookupHint(image));
</script>

<div class="shown">
  <div class="avatar"><Cover hash={image.cover} size={256} round /></div>
  <div class="says">
    <p class="note">{sourceText(image)}</p>
    {#if image.credit}<ArtistCredit credit={image.credit} />{/if}
    {#if hint}<p class="note">{hint}</p>{/if}
  </div>
</div>
<div class="row">
  <button class="btn" disabled={busy} onclick={() => fileInput?.click()}><Icon name="upload" size={18} /> {t("Bild hochladen")}</button>
  {#if image.locked}
    <button class="btn" disabled={busy} onclick={onsearch}><Icon name="search" size={18} /> {t("Wieder automatisch suchen")}</button>
  {:else}
    <button class="btn ghost" disabled={busy} onclick={onremove}>{t("Entfernen")}</button>
  {/if}
  <input
    bind:this={fileInput}
    type="file"
    accept="image/jpeg,image/png,image/webp"
    hidden
    onchange={() => {
      const file = fileInput?.files?.[0];
      if (file) onupload(file);
      if (fileInput) fileInput.value = ""; // the same file can be chosen again
    }}
  />
</div>
<p class="note">{t("JPEG, PNG oder WebP, bis 10 MB. Das Bild wird auf dem Server gespeichert; die Musikdateien und -ordner werden nicht verändert.")}</p>

<style>
  .shown {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .avatar {
    flex: none;
    width: 96px;
    height: 96px;
  }
  .says {
    display: grid;
    gap: 6px;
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
</style>
