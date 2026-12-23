<script lang="ts">
  // What a library folder holds: "Musik" or "Hörbücher". A real <select>, so the keyboard and screen
  // readers work without anything of our own. With a `caption` it is a labelled row of its own.
  import { t } from "../i18n.svelte";
  import { kindPicker, type RootKind } from "../rootKind";

  let { value, onpick, label, caption }: { value: RootKind; onpick: (kind: RootKind) => void; label?: string; caption?: string } = $props();
</script>

{#snippet select()}
  <select class="root-kind" aria-label={label} {value} onchange={kindPicker(onpick)}>
    <option value="music" selected={value === "music"}>{t("Musik")}</option>
    <option value="audiobook" selected={value === "audiobook"}>{t("Hörbücher")}</option>
  </select>
{/snippet}

{#if caption}
  <label class="kind-pick"><span>{caption}</span>{@render select()}</label>
{:else}
  {@render select()}
{/if}

<style>
  .kind-pick {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 12px 0 4px;
  }
</style>
