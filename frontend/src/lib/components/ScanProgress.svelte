<script lang="ts">
  // What the first-run scan shows: the number of files checked and an indeterminate bar. A screen reader
  // needs the bar's name (axe: aria-progressbar-name): "waiting" until the scan starts, then
  // "running".
  import { t } from "../i18n.svelte";

  let { status, progress }: { status: string; progress: number } = $props();

  const label = $derived(status === "queued" ? t("Scan wartet …") : t("Scan läuft"));
</script>

<small>{t("{n} Dateien geprüft", { n: progress })}</small>
<div class="set-progress" role="progressbar" aria-label={label}>
  <div class="indeterminate" style:width="100%"></div>
</div>
