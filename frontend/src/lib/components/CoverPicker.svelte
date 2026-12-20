<script module lang="ts">
  // The designs' drawing code is imported here only: this file is what both pages that pick covers
  // share, so it is no extra file for the start page to list (the bundle gate has no room for one).
  export { presetImage as drawDesign } from "../presetImage";
</script>

<script lang="ts">
  // Choose a cover: a built-in design, an own image, or back to the cover it had before (the first
  // track's for a playlist, audium's for an auto-playlist). The caller stores the choice.
  import { ApiError } from "../api";
  import { COVER_PRESETS } from "../coverPresets";
  import { toast } from "../ui.svelte";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import PlaylistCover from "./PlaylistCover.svelte";
  import { t } from "../i18n.svelte";
  import { shrinkImage } from "../shrinkImage";
  import { presetImage } from "../presetImage";

  let {
    preset,
    custom,
    resetLabel,
    note,
    choosePreset,
    drawn = true,
    upload,
    reset,
    onclose,
  }: {
    /** The built-in design chosen now (1-25), if any. */
    preset: number | null;
    /** A design or an own image is chosen: offer to go back. */
    custom: boolean;
    resetLabel: string;
    /** Shown below the buttons, e.g. who sees the cover. */
    note?: string;
    /** Gets the design's number and, if `drawn`, its image (Subsonic apps cannot draw the designs). */
    choosePreset: (n: number, image: Blob | null) => Promise<unknown>;
    /** Draw the design into an image for `choosePreset` (not where the pictures stay on the device). */
    drawn?: boolean;
    upload: (image: Blob) => Promise<unknown>;
    reset: () => Promise<unknown>;
    onclose: () => void;
  } = $props();

  let busy = $state(false);
  let fileInput: HTMLInputElement;

  async function save(fn: () => Promise<unknown>, done: string) {
    busy = true;
    try {
      await fn();
      toast(done);
      onclose();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Fehlgeschlagen"));
    } finally {
      busy = false;
    }
  }

  async function onFile(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    save(async () => upload(await shrinkImage(file)), t("Cover hochgeladen"));
  }
</script>

<Modal title={t("Cover ändern")} {onclose} width={520}>
  <!-- Styled in app.css (cover-grid, set-actions, set-note): the picker is shared by two lazily
       loaded pages, and a stylesheet of its own cost more than its rules in the bundle gate. -->
  <div class="cover-grid">
    {#each COVER_PRESETS as design, i (design.name)}
      {@const n = i + 1}
      <button
        class="cover-choice"
        class:on={preset === n}
        disabled={busy}
        title={t(design.name)}
        aria-label={t("Cover „{name}“", { name: t(design.name) })}
        aria-pressed={preset === n}
        onclick={() => save(async () => choosePreset(n, drawn ? await presetImage(n) : null), t("Cover geändert"))}
      >
        <PlaylistCover playlist={{ cover: null, cover_preset: n }} />
      </button>
    {/each}
  </div>

  <div class="set-actions">
    <button class="btn" disabled={busy} onclick={() => fileInput.click()}><Icon name="upload" size={18} /> {t("Eigenes Bild")}</button>
    {#if custom}
      <button class="btn ghost" disabled={busy} onclick={() => save(reset, t("Cover zurückgesetzt"))}>
        {resetLabel}
      </button>
    {/if}
    <input bind:this={fileInput} type="file" accept="image/*" hidden onchange={onFile} />
  </div>
  {#if note}<p class="set-note">{note}</p>{/if}
</Modal>
