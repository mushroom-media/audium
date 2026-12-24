<script lang="ts">
  // ±30 seconds in an audiobook, in the place of shuffle and repeat. A real button: the keyboard,
  // focus ring and screen readers come with it.
  import { skipBy, SKIP_SECONDS } from "../audiobook";
  import { t } from "../i18n.svelte";

  let { back = false, size = 18 }: { back?: boolean; size?: number } = $props();
  const delta = $derived(back ? -SKIP_SECONDS : SKIP_SECONDS);
  const label = $derived(back ? t("{n} Sekunden zurück", { n: SKIP_SECONDS }) : t("{n} Sekunden vor", { n: SKIP_SECONDS }));
</script>

<button class="icon-btn skip" onclick={skipBy(delta)} title={label} aria-label={label} style:font-size="{size * 0.7}px">
  <span aria-hidden="true">{back ? "−" : "+"}{SKIP_SECONDS}</span>
</button>

<style>
  .skip {
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
</style>
