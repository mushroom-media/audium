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

  let {
    preset,
    custom,
    resetLabel,
    note,
    choosePreset,
    upload,
    reset,
    onclose,
  }: {
    /** The built-in design chosen now (1-25), if any. */
    preset: number | null;
    /** A design or an own image is chosen: offer to go back. */
    custom: boolean;
    resetLabel: string;
    /** Shown above the designs, e.g. who sees the cover. */
    note?: string;
    choosePreset: (n: number) => Promise<unknown>;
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

<Modal title={t("Cover ändern")} onclose={onclose} width={520}>
  {#if note}<p class="note">{note}</p>{/if}
  <div class="grid">
    {#each COVER_PRESETS as design, i (design.name)}
      {@const n = i + 1}
      <button
        class="choice"
        class:on={preset === n}
        disabled={busy}
        title={t(design.name)}
        aria-label={t("Cover „{name}“", { name: t(design.name) })}
        aria-pressed={preset === n}
        onclick={() => save(() => choosePreset(n), t("Cover geändert"))}
      >
        <PlaylistCover playlist={{ cover: null, cover_preset: n }} />
      </button>
    {/each}
  </div>

  <div class="actions">
    <button class="btn" disabled={busy} onclick={() => fileInput.click()}><Icon name="upload" size={18} /> {t("Eigenes Bild")}</button>
    {#if custom}
      <button class="btn ghost" disabled={busy} onclick={() => save(reset, t("Cover zurückgesetzt"))}>
        {resetLabel}
      </button>
    {/if}
    <input bind:this={fileInput} type="file" accept="image/*" hidden onchange={onFile} />
  </div>
</Modal>

<style>
  .note {
    margin: 0 0 14px;
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 10px;
  }
  .choice {
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    cursor: pointer;
    outline: 2px solid transparent;
    outline-offset: 2px;
  }
  @media (hover: hover) {
    .choice:hover {
      outline-color: var(--text-faint);
    }
  }
  .choice.on {
    outline-color: var(--accent);
  }
  /* The transparent outline above would hide the global focus ring (WCAG 2.4.7). The chosen design
     already has the accent outline: a keyboard focus on it gets a wider one. */
  .choice:focus-visible {
    outline: 2px solid var(--accent);
  }
  .choice.on:focus-visible {
    outline-width: 3px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 18px;
  }
  @media (max-width: 420px) {
    .grid {
      grid-template-columns: repeat(4, 1fr);
    }
  }
</style>
